use crate::frame::*;

#[test]
fn cursor_tolerance() {
    let black = vec![0; 720 * 450];
    let mut changed = black.clone();
    changed[0] = 26;
    changed[24 * 720 + 1] = 255;
    assert!(same(&black, &changed));
    changed[25 * 720] = 25;
    assert!(same(&black, &changed));
    changed[25 * 720] = 26;
    assert!(!same(&black, &changed));
    changed[25 * 720] = 0;
    changed[2] = 255;
    assert!(!same(&black, &changed));
}

#[test]
fn grey_box() {
    let mut pixels = vec![0; 1440 * 450 * 4];
    pixels[2] = 255;
    assert_eq!(grey(&pixels, 1440, 450)[0], 38);
}

#[test]
fn cropped_scaled_coordinates() {
    let area = Area {
        left: -1600,
        top: 50,
        w: 3200,
        h: 1800,
        ..Default::default()
    };
    assert_eq!(area.size(), (1920, 1080));
    assert_eq!(area.map(960., 540.).unwrap(), (0, 950));
    assert!(area.map(1920., 0.).is_err());
    assert!(area.map(-1., 500.).is_err());
}

#[test]
fn expired_or_displaced_frame_is_not_actionable() {
    use std::time::{Duration, Instant};
    let area = Area {
        w: 800,
        h: 600,
        window: 1,
        pid: 1,
        ..Default::default()
    };
    let mut frame = Frame {
        id: 4,
        area,
        grey: vec![],
        taken: Instant::now(),
    };
    assert!(frame.check(4, area).is_ok());
    assert!(frame.check(3, area).is_err());
    for moved in [
        Area { left: 1, ..area },
        Area { pid: 2, ..area },
        Area { window: 2, ..area },
        Area { crop_x: 1, ..area },
    ] {
        assert!(frame.check(4, moved).is_err());
    }
    frame.taken -= Duration::from_secs(31);
    assert!(frame.check(4, area).is_err());
}

#[test]
fn shapes_and_limits() {
    use crate::draw::render;
    use serde_json::json;
    let area = Area {
        w: 500,
        h: 320,
        left: -500,
        top: 200,
        ..Default::default()
    };
    for kind in [
        "box",
        "highlight",
        "circle",
        "arrow",
        "line",
        "step",
        "card",
        "label",
        "pen",
        "marker",
    ] {
        let mut spec = json!({"type":kind,"x":100,"y":110,"x2":300,"y2":200,"points":[[80,100],[200,120]],"color":"#33BBCC"});
        if matches!(kind, "card" | "label" | "step") {
            spec["text"] = json!("2");
        }
        let shape = serde_json::from_value(spec).unwrap();
        let mut image = render(area, &[shape], 144).unwrap();
        assert!(
            image.pixels().iter().skip(3).step_by(4).any(|a| *a > 0),
            "{kind}"
        );
        assert_eq!(image.pixels()[3], 0);
    }
    let invalid =
        serde_json::from_value(json!({"type":"marker","x":0,"y":0,"points":vec![[1,1];49]}))
            .unwrap();
    assert!(render(area, &[invalid], 96).is_err());
}

#[test]
fn synthetic_window_capture() {
    use crate::capture;
    use std::ptr::null_mut;
    use windows_sys::{w, Win32::UI::WindowsAndMessaging::*};
    unsafe {
        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            w!("STATIC"),
            w!("Synthetic"),
            WS_POPUP | WS_VISIBLE | 6,
            0,
            0,
            400,
            300,
            null_mut(),
            null_mut(),
            null_mut(),
            null_mut(),
        );
        assert!(!hwnd.is_null());
        let area = Area {
            active: true,
            window: hwnd as isize,
            full_w: 400,
            full_h: 300,
            crop_x: 20,
            crop_y: 40,
            w: 320,
            h: 240,
            ..Default::default()
        };
        windows_sys::Win32::Graphics::Gdi::UpdateWindow(hwnd);
        windows_sys::Win32::Graphics::Dwm::DwmFlush();
        let result = capture::read(area);
        DestroyWindow(hwnd);
        let mut image = result.unwrap();
        let pixels = image.pixels();
        assert_eq!(pixels.len(), 320 * 240 * 4);
        assert_eq!(&pixels[..3], &[255; 3]);
        assert!(jpeg(pixels, 320, 240).unwrap().starts_with("/9j/"));
    }
}

#[test]
fn overlay_prompt_is_click_through_and_excluded() {
    use crate::confirm::{Pending, Prompt};
    use std::time::Duration;
    use windows_sys::{w, Win32::UI::WindowsAndMessaging::*};
    let area = Area {
        left: 100,
        top: 100,
        w: 660,
        h: 350,
        ..Default::default()
    };
    let prompt = Pending::show(
        Prompt {
            id: 8,
            area,
            x: 250.,
            y: 100.,
            timeout: 50,
        },
        5,
        96,
    )
    .unwrap();
    assert!(prompt.matches(12));
    assert!(prompt.matches(13));
    assert!(!prompt.matches(10));
    unsafe {
        let hwnd = FindWindowW(w!("STATIC"), w!("PrimeAI Live"));
        assert!(!hwnd.is_null());
        let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        for flag in [
            WS_EX_LAYERED,
            WS_EX_NOACTIVATE,
            WS_EX_TRANSPARENT,
            WS_EX_TOPMOST,
        ] {
            assert_ne!(style & flag, 0);
        }
        let mut affinity = 0;
        assert_ne!(GetWindowDisplayAffinity(hwnd, &mut affinity), 0);
        assert_eq!(affinity, WDA_EXCLUDEFROMCAPTURE);
        assert_ne!(hwnd, GetForegroundWindow());
    }
    std::thread::sleep(Duration::from_millis(55));
    assert!(prompt.expired());
    prompt.finish(0);
}

#[test]
fn confirmation_is_target_specific() {
    use crate::confirm::Offer;
    let offer = || Offer::new(1, 60., 70., 1000);
    assert!(offer().matches(1, 60., 70.));
    assert!(!offer().matches(2, 60., 70.));
    assert!(!offer().matches(1, 61., 70.));
    assert!(!Offer::new(1, 60., 70., 0).matches(1, 60., 70.));
}

#[test]
fn synthetic_annotation_preview() {
    use crate::draw::{badge, prompt, render};
    use serde_json::json;
    let area = Area {
        w: 960,
        h: 540,
        ..Default::default()
    };
    let shapes = serde_json::from_value::<Vec<_>>(json!([
    {"type":"box","x":88,"y":115,"width":210,"height":58,"color":"#1373EB"},
    {"type":"arrow","x":415,"y":210,"x2":304,"y2":152,"color":"#1373EB"},
    {"type":"step","x":60,"y":143,"radius":18,"text":"1"},
    {"type":"highlight","x":90,"y":204,"width":195,"height":54,"color":"#F7D145"},
    {"type":"marker","x":98,"y":324,"points":[[160,338],[240,315]],"color":"#67AF86"},
    {"type":"card","x":415,"y":220,"height":65,"width":280,"text":"Выберите нужную кнопку"}
    ]))
    .unwrap();
    let mut canvas = render(area, &shapes, 96).unwrap();
    let mut title = badge(230, 36).unwrap();
    assert_eq!(title.pixels()[3], 0);
    let mut confirmation = prompt(
        Area {
            w: 490,
            h: 108,
            ..Default::default()
        },
        245,
        26,
        false,
        96,
    )
    .unwrap();
    let mut rgb = vec![245u8; 960 * 540 * 3];
    let mut composite = |pixels: &[u8], w: usize, left: usize, top: usize| {
        for (i, p) in pixels.as_chunks::<4>().0.iter().enumerate() {
            let index = ((i / w + top) * 960 + left + i % w) * 3;
            for c in 0..3 {
                rgb[index + c] = p[2 - c]
                    .saturating_add(((255 - p[3]) as u16 * rgb[index + c] as u16 / 255) as u8);
            }
        }
    };
    composite(canvas.pixels(), 960, 0, 0);
    composite(title.pixels(), 230, 718, 12);
    composite(confirmation.pixels(), 490, 235, 370);
    assert_eq!(&rgb[3 * (960 * 450 + 245)..][..3], &[32, 32, 36]);
    std::fs::create_dir_all("target").unwrap();
    jpeg_encoder::Encoder::new_file("target/synthetic.jpg", 96)
        .unwrap()
        .encode(&rgb, 960, 540, jpeg_encoder::ColorType::Rgb)
        .unwrap();
}
