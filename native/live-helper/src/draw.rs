use crate::{bitmap::Bitmap, frame::Area, Result};
use serde::Deserialize;
use std::{mem::zeroed, ptr::null};
use windows_sys::Win32::{Foundation::RECT, Graphics::Gdi::*};

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Arrow,
    Circle,
    Box,
    Highlight,
    Line,
    Pen,
    Marker,
    Label,
    Step,
    Card,
}
#[derive(Deserialize)]
pub struct Shape {
    #[serde(rename = "type")]
    kind: Kind,
    x: f64,
    y: f64,
    x2: Option<f64>,
    y2: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    radius: Option<f64>,
    text: Option<String>,
    color: Option<String>,
    points: Option<Vec<[f64; 2]>>,
}

fn color(value: Option<&str>) -> Result<u32> {
    let hex = value
        .unwrap_or("#FF954B")
        .strip_prefix('#')
        .filter(|s| s.len() == 6 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or("invalid_color")?;
    let rgb = u32::from_str_radix(hex, 16).map_err(|_| "invalid_color")?;
    Ok((rgb.swap_bytes() >> 8).max(1))
}

pub fn render(a: Area, shapes: &[Shape], dpi: u32) -> Result<Bitmap> {
    if shapes.len() > 12 {
        return Err("invalid_shapes");
    }
    let mut canvas = Bitmap::new(a.w, a.h)?;
    let mut translucent = Vec::new();
    canvas.pixels().fill(0);
    let scale = dpi.max(96) as f64 / 96.;
    let unit = |v: f64| (v * scale).round() as i32;
    for shape in shapes {
        let project = |x, y| a.map(x, y).map(|(x, y)| (x - a.left, y - a.top));
        let (x, y) = project(shape.x, shape.y)?;
        let (w, h) = a.size();
        let dx = |d: f64| (d.clamp(0., w as f64) * a.w as f64 / w as f64).round() as i32;
        let dy = |d: f64| (d.clamp(0., h as f64) * a.h as f64 / h as f64).round() as i32;
        let right = shape
            .x2
            .map(dx)
            .unwrap_or(x + dx(shape.width.unwrap_or(96.)));
        let bottom = shape
            .y2
            .map(dy)
            .unwrap_or(y + dy(shape.height.unwrap_or(48.)));
        let r = dx(shape.radius.unwrap_or(24.)).max(2);
        let mut ink = color(shape.color.as_deref())?;
        if matches!(shape.kind, Kind::Highlight | Kind::Marker) {
            ink = (ink & 0xfefefe) | 0x010101;
            translucent.push(ink);
        } else if ink & 0x010101 == 0x010101 {
            ink -= 1;
        }
        let points = shape.points.as_deref().unwrap_or_default();
        if points.len() > 48 || shape.text.as_ref().is_some_and(|s| s.chars().count() > 500) {
            return Err("invalid_shape");
        }
        let path = points
            .iter()
            .map(|[x, y]| project(*x, *y))
            .collect::<Result<Vec<_>>>()?;
        let dc = canvas.dc;
        unsafe {
            let pen = CreatePen(
                PS_SOLID,
                unit(if matches!(shape.kind, Kind::Marker) {
                    14.
                } else {
                    3.
                }),
                ink,
            );
            let filled = matches!(shape.kind, Kind::Step | Kind::Highlight);
            let brush = if filled {
                CreateSolidBrush(ink)
            } else {
                GetStockObject(NULL_BRUSH)
            };
            let old_pen = SelectObject(dc, pen);
            let old_brush = SelectObject(dc, brush);
            MoveToEx(dc, x, y, std::ptr::null_mut());
            match shape.kind {
                Kind::Line | Kind::Arrow => {
                    LineTo(dc, right, bottom);
                    if matches!(shape.kind, Kind::Arrow) {
                        let angle = ((bottom - y) as f64).atan2((right - x) as f64);
                        for side in [-0.5, 0.5] {
                            MoveToEx(dc, right, bottom, std::ptr::null_mut());
                            LineTo(
                                dc,
                                right - unit(17. * (angle + side).cos()),
                                bottom - unit(17. * (angle + side).sin()),
                            );
                        }
                    }
                }
                Kind::Box | Kind::Highlight => {
                    Rectangle(dc, x.min(right), y.min(bottom), x.max(right), y.max(bottom));
                }
                Kind::Circle | Kind::Step => {
                    Ellipse(dc, x - r, y - r, x + r, y + r);
                }
                Kind::Pen | Kind::Marker => {
                    for (px, py) in path {
                        LineTo(dc, px, py);
                    }
                }
                Kind::Label | Kind::Card => {}
            }
            SelectObject(dc, old_pen);
            SelectObject(dc, old_brush);
            DeleteObject(pen);
            if filled {
                DeleteObject(brush);
            }
            if let Some(text) = &shape.text {
                let step = matches!(shape.kind, Kind::Step);
                let card = matches!(shape.kind, Kind::Card);
                let label = matches!(shape.kind, Kind::Label);
                let width = if step {
                    r * 2
                } else if card {
                    dx(shape.width.unwrap_or(340.))
                } else {
                    unit(270.)
                }
                .min(a.w);
                let height = if step {
                    r * 2
                } else if card {
                    dy(shape.height.unwrap_or(128.))
                } else {
                    unit(34.)
                }
                .min(a.h);
                let left = (if step { x - r } else { x }).clamp(0, a.w - width);
                let top = (if step {
                    y - r
                } else if label || card {
                    y
                } else {
                    y - height - unit(4.)
                })
                .clamp(0, a.h - height);
                let mut rect = RECT {
                    left,
                    top,
                    right: left + width,
                    bottom: top + height,
                };
                if !step {
                    panel(dc, rect, unit(20.));
                    let inset = unit(12.).min(width / 5);
                    rect.left += inset;
                    rect.right -= inset;
                    if card {
                        let margin = unit(10.).min(height / 4);
                        rounded(
                            dc,
                            RECT {
                                left: left + inset,
                                top: top + margin,
                                right: left + inset + unit(4.),
                                bottom: top + height - margin,
                            },
                            unit(4.),
                            ORANGE,
                        );
                        rect.left += inset;
                    }
                }
                caption(
                    dc,
                    &mut rect,
                    text,
                    unit(16.),
                    if step { 1 } else { 0xffffff },
                    card,
                );
            }
        }
    }
    for p in canvas.pixels().as_chunks_mut::<4>().0 {
        if p[0] | p[1] | p[2] != 0 {
            let color = u32::from_be_bytes([0, p[0], p[1], p[2]]);
            p[3] = if translucent.contains(&color) {
                78
            } else {
                244
            };
            for c in 0..3 {
                p[c] = (p[c] as u16 * p[3] as u16 / 255) as u8;
            }
        }
    }
    Ok(canvas)
}

unsafe fn caption(dc: HDC, rect: &mut RECT, text: &str, size: i32, color: u32, wrap: bool) {
    let mut spec: LOGFONTW = zeroed();
    spec.lfHeight = -size;
    spec.lfWeight = 600;
    spec.lfQuality = ANTIALIASED_QUALITY;
    spec.lfCharSet = DEFAULT_CHARSET;
    for (dest, c) in spec.lfFaceName.iter_mut().zip("Segoe UI".encode_utf16()) {
        *dest = c;
    }
    let font = CreateFontIndirectW(&spec);
    let previous = SelectObject(dc, font);
    SetTextColor(dc, color);
    SetBkMode(dc, TRANSPARENT as i32);
    let text: Vec<u16> = text.encode_utf16().collect();
    let flags = if wrap {
        let mut measured = *rect;
        let height = DrawTextW(
            dc,
            text.as_ptr(),
            text.len() as i32,
            &mut measured,
            DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX,
        );
        rect.top += ((rect.bottom - rect.top - height) / 2).max(0);
        DT_WORDBREAK
    } else {
        DT_SINGLELINE | DT_VCENTER
    };
    DrawTextW(
        dc,
        if text.is_empty() {
            null()
        } else {
            text.as_ptr()
        },
        text.len() as i32,
        rect,
        DT_CENTER | DT_NOPREFIX | DT_END_ELLIPSIS | flags,
    );
    SelectObject(dc, previous);
    DeleteObject(font);
}

const CHARCOAL: u32 = 0x242020;
const ORANGE: u32 = 0x4b95ff;

unsafe fn rounded(dc: HDC, r: RECT, diameter: i32, color: u32) {
    let fill = CreateSolidBrush(color);
    let previous = SelectObject(dc, fill);
    let pen = SelectObject(dc, GetStockObject(NULL_PEN));
    RoundRect(dc, r.left, r.top, r.right, r.bottom, diameter, diameter);
    SelectObject(dc, pen);
    SelectObject(dc, previous);
    DeleteObject(fill);
}

unsafe fn panel(dc: HDC, mut r: RECT, diameter: i32) {
    rounded(dc, r, diameter, 0x514b49);
    r.left += 1;
    r.top += 1;
    r.right -= 1;
    r.bottom -= 1;
    rounded(dc, r, diameter - 2, CHARCOAL);
}

fn opaque_ink(bitmap: &mut Bitmap) {
    for p in bitmap.pixels().as_chunks_mut::<4>().0 {
        if p[0] | p[1] | p[2] != 0 {
            p[3] = 255;
        }
    }
}

pub fn badge(w: i32, h: i32) -> Result<Bitmap> {
    let mut bitmap = Bitmap::new(w, h)?;
    bitmap.pixels().fill(0);
    let unit = |v: i32| v * h / 36;
    unsafe {
        let dc = bitmap.dc;
        let region = |left, right| RECT {
            left: unit(left),
            top: 0,
            right: unit(right),
            bottom: h,
        };
        panel(
            dc,
            RECT {
                left: 0,
                top: 0,
                right: w,
                bottom: h,
            },
            h,
        );
        rounded(
            dc,
            RECT {
                top: unit(13),
                bottom: unit(23),
                ..region(14, 24)
            },
            unit(10),
            ORANGE,
        );
        caption(dc, &mut region(28, 72), "LIVE", unit(15), ORANGE, false);
        rounded(
            dc,
            RECT {
                top: unit(9),
                bottom: unit(27),
                ..region(80, 81)
            },
            1,
            0x645f5d,
        );
        caption(
            dc,
            &mut region(84, 222),
            "Ctrl + Alt + Esc",
            unit(15),
            0xffffff,
            false,
        );
    }
    opaque_ink(&mut bitmap);
    Ok(bitmap)
}

pub fn prompt(a: Area, x: i32, y: i32, above: bool, dpi: u32) -> Result<Bitmap> {
    let mut bitmap = Bitmap::new(a.w, a.h)?;
    bitmap.pixels().fill(0);
    let unit = |v: i32| v * dpi as i32 / 96;
    unsafe {
        let dc = bitmap.dc;
        for (size, color) in [(6, CHARCOAL), (3, ORANGE)] {
            let pen = CreatePen(PS_SOLID, unit(size), color);
            let old = SelectObject(dc, pen);
            let brush = SelectObject(dc, GetStockObject(NULL_BRUSH));
            let r = unit(18);
            Ellipse(dc, x - r, y - r, x + r, y + r);
            SelectObject(dc, brush);
            SelectObject(dc, old);
            DeleteObject(pen);
        }
        let top = if above { 0 } else { a.h - unit(54) };
        let region = |left, right| RECT {
            left: unit(left),
            top,
            right: unit(right),
            bottom: top + unit(54),
        };
        panel(dc, region(0, 490), unit(26));
        let english = std::env::var("PRIMEAI_LIVE_LOCALE").as_deref() == Ok("intl");
        let (yes, no) = if english {
            ("Click", "Cancel")
        } else {
            ("Нажать", "Отменить")
        };
        for (start, end, key, label, label_end, fill, ink) in [
            (12, 142, "Ctrl+Alt+Enter", yes, 218, ORANGE, CHARCOAL),
            (232, 396, "Ctrl+Alt+Backspace", no, 484, 0x453e3b, 0xffffff),
        ] {
            let mut chip = region(start, end);
            chip.top += unit(11);
            chip.bottom -= unit(11);
            rounded(dc, chip, unit(14), fill);
            caption(dc, &mut chip, key, unit(15), ink, false);
            caption(
                dc,
                &mut region(end, label_end),
                label,
                unit(15),
                0xffffff,
                false,
            );
        }
        rounded(
            dc,
            RECT {
                top: top + unit(14),
                bottom: top + unit(40),
                ..region(219, 220)
            },
            1,
            0x645f5d,
        );
    }
    opaque_ink(&mut bitmap);
    Ok(bitmap)
}
