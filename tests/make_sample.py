#!/usr/bin/env python3
"""Builds sample meal-plan workbooks dated relative to today, and extracts their XML parts to JSON
so tests/gas_mock.js can feed them to the real Apps Script code.

  python3 tests/make_sample.py        -> tests/sample/scenario-*.json
Requires: pip install openpyxl
"""
import datetime as dt, json, os, zipfile, io
import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'sample')
os.makedirs(OUT, exist_ok=True)

today = dt.date.today()
sunday = today - dt.timedelta(days=(today.weekday() + 1) % 7)   # weeks start on Sunday

def label(start):
    end = start + dt.timedelta(days=6)
    if start.month == end.month:
        return f"{start:%b} {start.day}-{end.day}"
    return f"{start:%b} {start.day}-{end:%b} {end.day}"

DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
ROWS = ['Breakfast', 'Kids', 'Lunch', 'Kids', 'Snack', 'Dinner']

def sheet(ws, start, tag):
    ws.append([label(start)] + DAYS)
    for r in ROWS:
        ws.append([r] + [f"{tag} {r.lower()} {d[:3]}" + ("\nwith a second line" if r == 'Dinner' else '') for d in DAYS])
    ws['B13'] = 'outside the range'

def build(name, starts):
    wb = openpyxl.Workbook(); wb.remove(wb.active)
    for i, s in enumerate(starts):
        sheet(wb.create_sheet(label(s).replace('/', '-')), s, f"W{i + 1}")
    buf = io.BytesIO(); wb.save(buf)
    z = zipfile.ZipFile(buf)
    parts = {n: z.read(n).decode('utf-8') for n in z.namelist() if n.endswith(('.xml', '.rels'))}
    with open(os.path.join(OUT, f'scenario-{name}.json'), 'w') as f:
        json.dump({'tabs': [label(s) for s in starts], 'parts': parts}, f)

W = dt.timedelta(days=7)
build('current-first', [sunday, sunday - W, sunday - 2 * W])          # leftmost = this week, no next week
build('next-first', [sunday + W, sunday, sunday - W])                 # next week planned ahead
build('week-after-next', [sunday + 2 * W, sunday, sunday - W])        # next week missing, week after next present
print('wrote', sorted(os.listdir(OUT)))
