use crate::Result;
use base64::{engine::general_purpose::STANDARD, Engine};
use jpeg_encoder::{ColorType, Encoder};
use std::time::{Duration, Instant};

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Area {
    pub left: i32,
    pub top: i32,
    pub w: i32,
    pub h: i32,
    pub window: isize,
    pub pid: u32,
    pub active: bool,
    pub crop_x: i32,
    pub crop_y: i32,
    pub full_w: i32,
    pub full_h: i32,
}
impl Area {
    pub fn size(self) -> (i32, i32) {
        let ratio = 1920.0 / self.w.max(self.h).max(1920) as f64;
        let scale = |v: i32| (v as f64 * ratio).round().max(1.) as i32;
        (scale(self.w), scale(self.h))
    }
    pub fn map(self, x: f64, y: f64) -> Result<(i32, i32)> {
        let (w, h) = self.size();
        if !(0.0..w as f64).contains(&x) || !(0.0..h as f64).contains(&y) {
            return Err("invalid_coordinates");
        }
        Ok((
            self.left + (x * self.w as f64 / w as f64) as i32,
            self.top + (y * self.h as f64 / h as f64) as i32,
        ))
    }
}

pub struct Frame {
    pub id: u64,
    pub area: Area,
    pub grey: Vec<u8>,
    pub taken: Instant,
}
impl Frame {
    pub fn check(&self, id: u64, area: Area) -> Result<()> {
        if id != self.id || self.area != area || self.taken.elapsed() > Duration::from_secs(30) {
            return Err("stale_frame");
        }
        Ok(())
    }
}

pub fn jpeg(pixels: &[u8], w: i32, h: i32) -> Result<String> {
    for quality in [84, 68, 48, 30] {
        let mut bytes = Vec::new();
        Encoder::new(&mut bytes, quality)
            .encode(pixels, w as u16, h as u16, ColorType::Bgra)
            .map_err(|_| "encode_failed")?;
        if bytes.len() <= 2 * 1024 * 1024 {
            return Ok(STANDARD.encode(bytes));
        }
    }
    Err("frame_too_large")
}

pub fn grey(pixels: &[u8], w: i32, h: i32) -> Vec<u8> {
    let mut out = Vec::with_capacity(720 * 450);
    let edge = |i, src, dst| (i * src + dst / 2) / dst;
    for y in 0..450 {
        let start = edge(y, h, 450);
        let end = edge(y + 1, h, 450);
        let top = if start == end {
            (2 * y + 1) * h / 900
        } else {
            start
        };
        for x in 0..720 {
            let start = edge(x, w, 720);
            let right = edge(x + 1, w, 720);
            let left = if start == right {
                (2 * x + 1) * w / 1440
            } else {
                start
            };
            let (mut sum, mut count) = (0u32, 0u32);
            for row in top..end.max(top + 1) {
                for col in left..right.max(left + 1) {
                    let p = &pixels[((row * w + col) * 4) as usize..];
                    sum += (299 * p[2] as u32 + 587 * p[1] as u32 + 114 * p[0] as u32 + 500) / 1000;
                    count += 1;
                }
            }
            out.push(((sum + count / 2) / count) as u8);
        }
    }
    out
}

pub fn same(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    if a == b {
        return true;
    }
    let (mut left, mut right, mut first) = (720, 0, 450);
    for (i, (a, b)) in a.iter().zip(b).enumerate() {
        if a.abs_diff(*b) > 25 {
            let (x, y) = (i % 720, i / 720);
            left = left.min(x);
            right = right.max(x);
            first = first.min(y);
            if right - left >= 2 || y - first >= 25 {
                return false;
            }
        }
    }
    true
}
