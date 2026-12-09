# ASTM fixtures

Worked examples from the two Roche host interface manuals in `labdoc/`:

- `c311/`: cobas c 311 Host Interface Manual, New Mode, v1.8 (Feb 2017), chapters 9–23
- `e411/`: cobas e 411 Host Interface Manual, v2.3 (Mar 2016)

One record per line. Lines starting with `#` are notes. The tests join records with `<CR>`, as on
the wire.

Cleaned of PDF artifacts only:

- the printed `[CR]` markers
- records the PDF broke across lines
- the stray space in `P|1 `
- the `糎` glyph before some e 411 result records
- blank demographic comments are space-filled to the lengths the manual gives (30/25/20/15/10)

Sample-ID padding is kept as printed, because the analyzer pads IDs and the host has to echo them
unchanged.
