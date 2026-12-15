#!/usr/bin/env python3
"""make-3d-photo.py - turn ordinary photos into 3D depth photos for My Little House.

Every output is ready to drop into the 照片厅 with "Add photos" / "Add folder"; the house
recognises it by its file name and hangs it in a 3D shadow-box frame that shows real depth
as you walk past it.

Outputs (short-edge packed, the colour photo and its depth map side by side):
  <stem>_3d_tb.jpg   landscape: colour on top, depth below       (JPEG quality 92)
  <stem>_3d_lr.jpg   portrait:  colour on the left, depth right  (JPEG quality 92)
  <stem>.rgbd.png    with --rgba: one RGBA PNG, alpha = depth (lossless, bigger)
Depth map: white = near (on the glass), black = far away.

Usage:
  python3 tools/make-3d-photo.py photo.jpg                 # AI depth, writes next to the photo
  python3 tools/make-3d-photo.py ~/Pictures/trip -o out/   # every photo in a folder
  python3 tools/make-3d-photo.py photo.jpg --rgba          # RGBA PNG instead of packed JPEG
  python3 tools/make-3d-photo.py old.rgbd.png --from-rgba  # repack RGBA depth PNGs (Pillow only)

Needs:
  AI mode:        pip install pillow torch transformers
                  (Depth Anything V2 Small, about 100 MB, downloaded once by transformers;
                   runs on Apple Silicon "mps", NVIDIA "cuda" or plain "cpu")
  --from-rgba:    pip install pillow
Everything runs on this computer; photos are never uploaded anywhere.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

MODEL_ID = "depth-anything/Depth-Anything-V2-Small-hf"
PHOTO_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".heic", ".heif"}
MAX_LONG_EDGE = 2048      # the house caps a packed photo's long edge at 2048 px
JPEG_QUALITY = 92


def need(module: str, install: str):
    """Import a module or explain how to install it, then stop."""
    try:
        return __import__(module)
    except ImportError:
        sys.exit(f"缺少 / missing: {module}\n  pip install {install}\n"
                 "(AI depth needs: pip install pillow torch transformers;"
                 " --from-rgba only needs: pip install pillow)")


def load_pillow():
    need("PIL", "pillow")
    from PIL import Image, ImageFilter, ImageOps
    try:                                   # optional: iPhone HEIC photos
        from pillow_heif import register_heif_opener  # type: ignore
        register_heif_opener()
    except ImportError:
        pass
    return Image, ImageFilter, ImageOps


def packed_size(w: int, h: int, layout: str, max_long: int = MAX_LONG_EDGE):
    """Colour-half size so the packed long edge <= max_long and the seam sits on a 16 px
    JPEG block edge (the same rule as housePhotoDepth.packedSize in arcade/photo-depth.js)."""
    k = min(1.0, max_long / (max(w, 2 * h) if layout == "tb" else max(2 * w, h)))
    hw, hh = max(1, round(w * k)), max(1, round(h * k))
    if layout == "tb" and hh >= 32:
        hh = hh // 16 * 16
        hw = min(max_long, max(1, round(w * hh / h)))
    if layout == "lr" and hw >= 32:
        hw = hw // 16 * 16
        hh = min(max_long, max(1, round(h * hw / w)))
    return hw, hh


def pack(rgb, depth, layout: str):
    """Colour + depth (both already the same size) -> one packed RGB image."""
    Image = sys.modules["PIL.Image"]
    w, h = rgb.size
    out = Image.new("RGB", (w, h * 2) if layout == "tb" else (w * 2, h))
    out.paste(rgb, (0, 0))
    out.paste(depth.convert("RGB"), (0, h) if layout == "tb" else (w, 0))
    return out


def pick_device(torch) -> str:
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


class DepthModel:
    """Depth Anything V2 Small through Hugging Face transformers."""

    def __init__(self):
        torch = need("torch", "torch")
        need("transformers", "transformers")
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation
        self.torch = torch
        self.device = pick_device(torch)
        print(f"loading {MODEL_ID} on {self.device} …", file=sys.stderr)
        self.processor = AutoImageProcessor.from_pretrained(MODEL_ID)
        self.model = AutoModelForDepthEstimation.from_pretrained(MODEL_ID).to(self.device).eval()

    def depth(self, image):
        """A greyscale 'L' image the size of `image`: white = near, black = far."""
        Image = sys.modules["PIL.Image"]
        torch = self.torch
        inputs = self.processor(images=image, return_tensors="pt").to(self.device)
        with torch.no_grad():
            predicted = self.model(**inputs).predicted_depth          # relative inverse depth
        resized = torch.nn.functional.interpolate(
            predicted.unsqueeze(1), size=(image.height, image.width), mode="bicubic", align_corners=False,
        ).squeeze(0).squeeze(0).float().cpu()
        # Robust normalisation: ignore the 1 % extremes so one bright pixel does not flatten the rest.
        lo, hi = torch.quantile(resized.flatten()[::7], torch.tensor([0.01, 0.99]))
        norm = ((resized - lo) / max(float(hi - lo), 1e-6)).clamp(0, 1)
        return Image.fromarray((norm.numpy() * 255).round().astype("uint8"))


def smooth(depth, image_filter, long_edge: int):
    """Gentle Gaussian smoothing: no jaggies at object edges, no visible blur."""
    radius = max(1.0, long_edge / 1024)
    return depth.filter(image_filter.GaussianBlur(radius=radius))


def output_name(src: Path, layout: str, rgba: bool) -> str:
    stem = src.stem
    for tail in (".rgbd", "_rgbd", "_depth"):
        if stem.lower().endswith(tail):
            stem = stem[: -len(tail)]
    stem = stem or src.stem
    return f"{stem}.rgbd.png" if rgba else f"{stem}_3d_{layout}.jpg"


def convert(src: Path, out_dir: Path, args, model) -> Path:
    Image, ImageFilter, ImageOps = sys.modules["PIL.Image"], sys.modules["PIL.ImageFilter"], sys.modules["PIL.ImageOps"]
    with Image.open(src) as opened:
        image = ImageOps.exif_transpose(opened)
        if args.from_rgba:
            if image.mode != "RGBA":
                raise ValueError("not an RGBA PNG (alpha must hold the depth)")
            rgb, depth = image.convert("RGB"), image.getchannel("A")
            lo, hi = depth.getextrema()
            if hi - lo < 4:
                raise ValueError("the alpha channel holds no depth")
        else:
            rgb = image.convert("RGB")
            depth = None
    layout = "tb" if rgb.width >= rgb.height else "lr"
    if args.rgba:
        limit = args.max_edge
        scale = min(1.0, limit / max(rgb.size))
        size = (max(1, round(rgb.width * scale)), max(1, round(rgb.height * scale)))
    else:
        size = packed_size(rgb.width, rgb.height, layout, args.max_edge)
    rgb_small = rgb.resize(size, Image.LANCZOS)
    if depth is None:
        depth = model.depth(rgb_small if max(rgb.size) > 1536 else rgb)
        depth = smooth(depth, ImageFilter, max(size))
    depth = depth.resize(size, Image.BICUBIC)
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / output_name(src, layout, args.rgba)
    if target.exists() and not args.force:
        raise FileExistsError(f"{target.name} exists (use --force to overwrite)")
    if args.rgba:
        out = rgb_small.copy()
        out.putalpha(depth)
        out.save(target, "PNG", optimize=True)
    else:
        pack(rgb_small, depth, layout).save(target, "JPEG", quality=JPEG_QUALITY, subsampling=0, optimize=True)
    return target


def collect(paths, from_rgba: bool):
    for p in paths:
        p = Path(p).expanduser()
        items = sorted(p.iterdir()) if p.is_dir() else [p]
        for f in items:
            if not f.is_file() or f.name.startswith("."):
                continue
            name = f.name.lower()
            if from_rgba:
                if name.endswith(".png"):
                    yield f
            elif f.suffix.lower() in PHOTO_SUFFIXES and "_3d" not in name and ".rgbd." not in name:
                yield f


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Make 3D depth photos for My Little House (照片厅).")
    ap.add_argument("inputs", nargs="+", help="photos and/or folders")
    ap.add_argument("-o", "--out", help="output folder (default: next to each photo)")
    ap.add_argument("--rgba", action="store_true", help="write <stem>.rgbd.png (alpha = depth) instead of a packed JPEG")
    ap.add_argument("--from-rgba", action="store_true", help="repack existing RGBA depth PNGs (needs only Pillow)")
    ap.add_argument("--max-edge", type=int, default=MAX_LONG_EDGE, help="long edge cap in pixels (default 2048)")
    ap.add_argument("--force", action="store_true", help="overwrite existing outputs")
    args = ap.parse_args(argv)
    if args.rgba and args.from_rgba:
        ap.error("--rgba and --from-rgba do opposite things; pick one")
    args.max_edge = max(64, min(8192, args.max_edge))

    load_pillow()
    files = list(collect(args.inputs, args.from_rgba))
    if not files:
        print("no photos found", file=sys.stderr)
        return 1
    model = None if args.from_rgba else DepthModel()
    done = failed = 0
    for f in files:
        try:
            target = convert(f, Path(args.out).expanduser() if args.out else f.parent, args, model)
            done += 1
            print(f"✓ {f.name} -> {target.name}")
        except Exception as error:                     # one bad photo never stops the rest
            failed += 1
            print(f"✗ {f.name}: {error}", file=sys.stderr)
    print(f"{done} made, {failed} skipped. Drop them into 照片厅 (📁 Add folder / 🖼 Add photos).")
    return 0 if done else 1


if __name__ == "__main__":
    sys.exit(main())
