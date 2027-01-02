mod action;
mod bitmap;
mod capture;
mod confirm;
mod draw;
mod frame;
mod overlay;
#[cfg(test)]
mod tests;
use frame::{grey, jpeg, same, Frame};
use overlay::{Command, Drawing, Overlay};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, Write},
    time::Instant,
};
use windows_sys::Win32::UI::HiDpi::*;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Source {
    Active,
    Primary,
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", rename_all_fields = "camelCase")]
enum Op {
    Capture {
        source: Source,
        force: bool,
    },
    Draw {
        frame_id: u64,
        shapes: Vec<draw::Shape>,
        duration_ms: u64,
    },
    Clear,
    Confirm {
        id: u64,
        frame_id: u64,
        x: f64,
        y: f64,
        timeout_ms: u64,
    },
    Action {
        frame_id: u64,
        action: action::Action,
    },
}
struct Session {
    frame: Option<Frame>,
    next: u64,
    overlay: Overlay,
    bound: Option<(isize, u32)>,
    offered: Option<confirm::Offer>,
}
impl Session {
    fn run(&mut self, op: Op) -> Result<Value> {
        match op {
            Op::Capture { source, force } => {
                let previous = self.frame.take();
                let active = source == Source::Active;
                let area = capture::area(active, self.bound)?;
                if active {
                    self.bound = Some((area.window, area.pid));
                }
                let taken = Instant::now();
                let mut image = capture::read(area)?;
                if capture::area(active, self.bound)? != area {
                    return Err("stale_frame");
                }
                let (width, height) = area.size();
                let pixels = image.pixels();
                let levels = grey(pixels, width, height);
                let changed = previous
                    .as_ref()
                    .is_none_or(|f| f.area != area || !same(&f.grey, &levels));
                let mut response = json!({"changed":changed,"width":width,"height":height});
                if force || changed {
                    response["image"] = json!(jpeg(pixels, width, height)?);
                    if changed {
                        self.offered = None;
                        self.overlay.update(Command::Clear)?;
                        self.next += 1;
                    }
                    self.frame = Some(Frame {
                        id: self.next,
                        area,
                        grey: levels,
                        taken,
                    });
                } else {
                    self.frame = previous;
                }
                response["frameId"] = json!(self.next);
                return Ok(response);
            }
            Op::Clear => self.overlay.update(Command::Clear)?,
            Op::Confirm {
                id,
                frame_id,
                x,
                y,
                timeout_ms,
            } => {
                let f = self.frame.as_ref().ok_or("stale_frame")?;
                f.check(frame_id, capture::area(f.area.active, self.bound)?)?;
                self.offered = None;
                self.overlay.update(Command::Confirm(confirm::Prompt {
                    id,
                    area: f.area,
                    x,
                    y,
                    timeout: timeout_ms,
                }))?;
                self.offered = Some(confirm::Offer::new(frame_id, x, y, timeout_ms));
                return Ok(Value::Null);
            }
            Op::Draw {
                frame_id,
                shapes,
                duration_ms,
            } => {
                let frame = self.frame.as_ref().ok_or("stale_frame")?;
                frame.check(frame_id, capture::area(frame.area.active, self.bound)?)?;
                self.overlay.update(Command::Draw(Drawing {
                    area: frame.area,
                    shapes,
                    duration: duration_ms,
                }))?;
            }
            Op::Action { frame_id, action } => {
                self.overlay.update(Command::Clear)?;
                let offered = self.offered.take();
                if let action::Action::Click { x, y } = action {
                    if !offered.is_some_and(|o| o.matches(frame_id, x, y)) {
                        return Err("confirmation_required");
                    }
                }
                action::execute(self.frame.take().ok_or("stale_frame")?, frame_id, action)?
            }
        }
        Ok(json!({}))
    }
}
fn main() {
    let dpi = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let mut session = if dpi == 0 {
        Err("dpi_unavailable")
    } else {
        Overlay::start().map(|overlay| Session {
            frame: None,
            next: 0,
            overlay,
            bound: None,
            offered: None,
        })
    };

    for line in io::stdin()
        .lock()
        .lines()
        .map_while(std::result::Result::ok)
    {
        let value = serde_json::from_str::<Value>(&line).unwrap_or(Value::Null);
        let id = value["id"].as_u64();
        let result = id
            .ok_or("invalid_request")
            .and_then(|_| serde_json::from_value(value).map_err(|_| "invalid_request"))
            .and_then(|op| session.as_mut().map_err(|e| *e)?.run(op));
        if !matches!(result, Ok(Value::Null)) {
            respond(id, result);
        }
    }
}
fn respond(id: impl Into<Option<u64>>, result: Result<Value>) {
    let mut stdout = io::stdout().lock();
    let mut response = match result {
        Ok(mut v) => {
            v["ok"] = json!(true);
            v
        }
        Err(e) => json!({"ok":false,"error":e}),
    };
    response["id"] = json!(id.into());
    if writeln!(stdout, "{response}")
        .and_then(|_| stdout.flush())
        .is_err()
    {
        std::process::exit(0);
    }
}
