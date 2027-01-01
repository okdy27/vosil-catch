"""Buat ikon dan content card World App (butuh: pip install pillow)."""
from PIL import Image, ImageDraw

LOGO = Image.open("public/coin.png").convert("RGBA")

def coin(img, cx, cy, r, ring="#E2E8F0"):
    d = ImageDraw.Draw(img)
    e = r + max(4, r // 10)
    d.ellipse([cx - e, cy - e, cx + e, cy + e], fill=ring)
    logo = LOGO.resize((r * 2, r * 2), Image.LANCZOS)
    img.paste(logo, (cx - r, cy - r), logo)

icon = Image.new("RGB", (1024, 1024), "#0B1330")
coin(icon, 512, 512, 380)
icon.save("public/icon.png")

# 345x240 @3x; 282 px paling bawah dibiarkan kosong
card = Image.new("RGB", (1035, 720), "#181A20")
d = ImageDraw.Draw(card)
coin(card, 517, 190, 130, "#FBBF24")
coin(card, 230, 130, 70)
coin(card, 810, 270, 80)
d.rounded_rectangle([390, 350, 645, 425], radius=30, fill="#38BDF8", outline="#E0F2FE", width=5)
card.save("assets/content-card.png")
