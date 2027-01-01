"""Buat ikon dan content card World App (butuh: pip install pillow)."""
from PIL import Image, ImageDraw

def coin(d, cx, cy, r, fill="#F8FAFC", line="#0F172A"):
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill, outline=line, width=max(2, r // 12))
    d.ellipse([cx - r * .45, cy - r * .74, cx + r * .45, cy + r * .74], outline=line, width=max(2, r // 9))
    h, w = r * .68, r * .34
    pts = [(0, -h), (w, -h * .55), (-w, -h * .15), (w, h * .25), (-w, h * .65), (0, h)]
    d.line([(cx + x, cy + y) for x, y in pts], fill=line, width=max(3, r // 6))

icon = Image.new("RGB", (1024, 1024), "#0284C7")
coin(ImageDraw.Draw(icon), 512, 512, 360)
icon.save("public/icon.png")

# 345x240 @3x; 282 px paling bawah dibiarkan kosong
card = Image.new("RGB", (1035, 720), "#181A20")
d = ImageDraw.Draw(card)
coin(d, 517, 190, 130, "#FBBF24", "#78350F")
coin(d, 230, 130, 70)
coin(d, 810, 270, 80)
d.rounded_rectangle([390, 350, 645, 425], radius=30, fill="#38BDF8", outline="#E0F2FE", width=5)
card.save("assets/content-card.png")
