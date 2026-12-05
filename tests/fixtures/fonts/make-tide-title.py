"""Build the renamed 650-weight Chinese title subset from the pinned source in README.md."""

import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont


title = "潮汐记录"
font = TTFont(sys.argv[1], recalcTimestamp=False)
instantiateVariableFont(font, {"wght": 650}, inplace=True)
options = subset.Options()
options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14, 16, 17]
options.glyph_names = True
subsetter = subset.Subsetter(options=options)
subsetter.populate(text=title)
subsetter.subset(font)
names = {
    1: "Doop Tide Title",
    2: "Semibold",
    3: "DoopTideTitle-Semibold-1",
    4: "Doop Tide Title Semibold",
    6: "DoopTideTitle-Semibold",
    16: "Doop Tide Title",
    17: "Semibold",
}
table = font["name"]
table.removeNames(nameID=list(names))
for name_id, value in names.items():
    table.setName(value, name_id, 3, 1, 0x409)
font.flavor = "woff2"
font.save(sys.argv[2])

reopened = TTFont(sys.argv[2])
assert set(reopened.getBestCmap()) == set(map(ord, title))
for character in title:
    print(f"U+{ord(character):04X}\t{character}\t{reopened.getBestCmap()[ord(character)]}")
