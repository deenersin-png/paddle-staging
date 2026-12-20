#!/usr/bin/env python3
"""Relief Runs tabs: write data/relief.json from the current pick.

Every district in data/manifest.json (the current pick) whose folder has a
holdowner.csv gets a tab on the Relief Runs page (holdowner-fall-2026.html),
in manifest order. Upload data/<district>/holdowner.csv and the
"Relief tabs" GitHub Action runs this and commits the new list, so the tab
appears without touching the page.

  key    -- used in ?district=<key> links and remembered in the browser:
            the manifest label in lower case, " Bus" dropped, spaces -> "-"
            ("Callowhill Bus" -> callowhill, "Frankford Rail" -> frankford-rail)
  name   -- the tab's text: the label without " Bus"
  folder -- data/<folder>/ holds holdowner.csv, weekday/saturday/sunday.csv, pdfs.csv
  added  -- the day the tab first appeared (kept from the previous file);
            the page marks a tab NEW for 14 days after it.

Usage: python tools/relief-tabs.py [repo root]   (prints what changed)
"""
import datetime
import json
import os
import re
import subprocess
import sys

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), ".."))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(DATA, "relief.json")


def tab_name(label):
    return re.sub(r"\s+bus$", "", label.strip(), flags=re.I)


def tab_key(label):
    return re.sub(r"[^a-z0-9]+", "-", tab_name(label).lower()).strip("-")


def first_added(folder):
    """Day holdowner.csv first entered git, else today."""
    try:
        out = subprocess.run(
            ["git", "log", "--diff-filter=A", "--format=%as", "--", f"data/{folder}/holdowner.csv"],
            cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        if out:
            return out[-1]
    except Exception:
        pass
    return datetime.date.today().isoformat()


def main():
    with open(os.path.join(DATA, "manifest.json"), encoding="utf-8") as f:
        manifest = json.load(f)

    old = {}
    if os.path.exists(OUT):
        try:
            with open(OUT, encoding="utf-8") as f:
                old = {t["folder"]: t for t in json.load(f).get("tabs", [])}
        except Exception:
            old = {}

    tabs, keys = [], set()
    for d in manifest.get("districts", []):
        folder = d.get("name", "")
        if not folder or not os.path.isfile(os.path.join(DATA, folder, "holdowner.csv")):
            continue
        label = d.get("label") or folder
        key = tab_key(label) or folder
        if key in keys:                       # two labels that look alike: fall back to the folder
            key = folder
        keys.add(key)
        added = (old.get(folder) or {}).get("added") or first_added(folder)
        tabs.append({"key": key, "name": tab_name(label), "folder": folder, "added": added})

    new_text = json.dumps({"tabs": tabs}, indent=2) + "\n"
    old_text = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
    if new_text == old_text:
        print("data/relief.json unchanged:", ", ".join(t["name"] for t in tabs))
        return
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(new_text)
    print("data/relief.json:", ", ".join(f'{t["name"]} ({t["folder"]})' for t in tabs))


if __name__ == "__main__":
    main()
