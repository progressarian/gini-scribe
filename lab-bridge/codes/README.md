# Analyzer code lists

Load each CSV in Settings → Lab → Codes & ignored codes → Import codes from CSV (preview first).

| File                      | Model             | Notes                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cobas-e411.csv`          | Roche cobas e 411 | All 27 host codes from the analyzer's Host Test Code Setting screens (photos 2026-12-09), pinned by `test_id`. One code can fill more than one test: T3, T4 and TSH also fill the TFT Total report, Vitamin D also fills VITAMIN - D3. PTH has two applications (680 and 232), both fill PTH. CrossLaps is sent in ng/mL; Scribe calculates the ng/L value |
| `sysmex-xn330.csv`        | Sysmex XN-330     | CBC + differential, pinned by `test_id` because the catalogue has two differentials with the same names (CBC and CBC PS). WBC is sent in 10^3/µL and stored as TLC per mm³ (factor 1000). DLC 100 and Mentzer Index are calculated by Scribe                                                                                                               |
| `sysmex-xn330-ignore.txt` | Sysmex XN-330     | Paste into Settings → Lab → Codes & ignored codes → Ignored codes. Values the XN-330 sends that no Scribe test uses (IG is sent whenever a differential is ordered; BASO#, RDW-SD, PDW, P-LCR and PCT have no catalogue test yet)                                                                                                                          |

Test ids are from the production catalogue, checked read-only on 2026-12-09. If a test is
renamed or re-created, the preview flags the row instead of guessing.
