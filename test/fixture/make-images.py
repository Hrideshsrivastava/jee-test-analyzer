# Generates placeholder question/solution PNGs for the fixture site.
import sys, uuid, json
from PIL import Image, ImageDraw
out = sys.argv[1]
subjects = ['Physics']*3 + ['Chemistry']*3 + ['Mathematics']*3
qs = []
for i, s in enumerate(subjects, 1):
    q = {'n': i, 'subject': s, 'q': str(uuid.uuid4()), 's': str(uuid.uuid4())}
    for kind, h, color in (('q', 140, (30, 30, 30)), ('s', 220, (20, 90, 40))):
        im = Image.new('RGB', (760, h), 'white')
        d = ImageDraw.Draw(im)
        d.rectangle([0, 0, 759, h - 1], outline=(200, 200, 210))
        label = f"Q{i} ({s}) - question text" if kind == 'q' else f"Solution for Q{i}: step 1 ... step 2 ... answer"
        d.text((16, 16), label, fill=color)
        d.text((16, 40), "Lorem ipsum physics/chem/maths placeholder content for fixture testing.", fill=(90, 90, 90))
        im.save(f"{out}/{q[kind]}.png")
    qs.append(q)
json.dump(qs, open(f"{out}/index.json", 'w'), indent=1)
