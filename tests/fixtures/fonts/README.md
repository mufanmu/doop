# Font fixtures

`nunito-sans-bold-italic.woff2` is Nunito Sans Bold Italic, copied from Storybook's bundled assets.
Copyright The Nunito Sans Project Authors; licensed under the SIL Open Font License 1.1
(https://openfontlicense.org). It is a real, browser-loadable WOFF2 (transformed glyph tables, multi-byte
table lengths) for `tests/fonts.test.ts`.

`doop-tide-title.woff2` is a renamed title-only subset of Noto Sans SC at weight 650. It covers
`潮汐记录`. The shipped license preserves the upstream copyright and full SIL Open Font License 1.1 text.
The source record pins the TTF and records both font digests and the license digest. Rebuild with
FontTools 4.60.1 and Brotli 1.2.0 using `python make-tide-title.py /path/to/NotoSansSC.ttf doop-tide-title.woff2`.
[Pinned source and checksums](doop-tide-title-source.json) · [License](doop-tide-title-OFL.txt)
