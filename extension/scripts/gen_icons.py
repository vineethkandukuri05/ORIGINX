import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "public", "icons")


def png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def write_png(path: str, width: int, height: int, rgba: bytearray) -> None:
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", ihdr) + png_chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + png_chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(data)


def rounded_rect_sdf(px: float, py: float, cx: float, cy: float, hx: float, hy: float, r: float) -> float:
    dx = abs(px - cx) - (hx - r)
    dy = abs(py - cy) - (hy - r)
    return math.hypot(max(dx, 0.0), max(dy, 0.0)) + min(max(dx, dy), 0.0) - r


def shield_inside(nx: float, ny: float) -> bool:
    if ny < -0.58 or ny > 0.62:
        return False
    if ny <= 0.05:
        t = (ny + 0.58) / 0.63
        half_w = 0.44 + 0.06 * (1.0 - abs(t - 0.15))
        if ny < -0.46:
            top_edge = -0.58 + 0.12 * (abs(nx) / 0.48)
            return abs(nx) <= half_w and ny >= top_edge
        return abs(nx) <= half_w
    else:
        t = (ny - 0.05) / 0.57
        half_w = 0.48 * max(0.0, 1.0 - t ** 1.35)
        return abs(nx) <= half_w


def shield_inner_check(nx: float, ny: float) -> bool:
    def seg_dist(x: float, y: float, x1: float, y1: float, x2: float, y2: float) -> float:
        vx, vy = x2 - x1, y2 - y1
        l2 = vx * vx + vy * vy
        t = max(0.0, min(1.0, ((x - x1) * vx + (y - y1) * vy) / l2))
        return math.hypot(x - (x1 + t * vx), y - (y1 + t * vy))

    d1 = seg_dist(nx, ny, -0.20, 0.02, -0.04, 0.18)
    d2 = seg_dist(nx, ny, -0.04, 0.18, 0.24, -0.14)
    return min(d1, d2) <= 0.085


def render_icon(size: int) -> bytearray:
    buf = bytearray(size * size * 4)
    ss = 4
    bg = (11, 18, 32)
    border = (38, 52, 90)
    sky = (56, 189, 248)

    for y in range(size):
        for x in range(size):
            r_acc = g_acc = b_acc = a_acc = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    px = x + (sx + 0.5) / ss
                    py = y + (sy + 0.5) / ss
                    sdf = rounded_rect_sdf(px, py, size / 2, size / 2, size / 2, size / 2, size * 0.22)
                    if sdf > 0:
                        continue
                    a_acc += 1.0
                    nx = (px / size) * 2.0 - 1.0
                    ny = (py / size) * 2.0 - 1.0

                    if shield_inside(nx, ny):
                        col = bg if shield_inner_check(nx, ny) else sky
                    elif sdf > -max(1.0, size * 0.04):
                        col = border
                    else:
                        col = bg

                    r_acc += col[0]
                    g_acc += col[1]
                    b_acc += col[2]

            samples = ss * ss
            idx = (y * size + x) * 4
            if a_acc > 0:
                buf[idx] = int(round(r_acc / a_acc))
                buf[idx + 1] = int(round(g_acc / a_acc))
                buf[idx + 2] = int(round(b_acc / a_acc))
                buf[idx + 3] = int(round(255 * a_acc / samples))
    return buf


os.makedirs(OUT_DIR, exist_ok=True)
for sz in (16, 48, 128):
    path = os.path.join(OUT_DIR, f"{sz}.png")
    write_png(path, sz, sz, render_icon(sz))
    print(f"Wrote {path} ({os.path.getsize(path)} bytes)")
