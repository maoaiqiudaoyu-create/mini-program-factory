"""Read the Markdown registry. Never install, fetch, import or execute a skill."""
import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
START = "<!-- skill-registry:start -->"
END = "<!-- skill-registry:end -->"
COLUMNS = ["id", "name", "kind", "stages", "skill_file", "source", "install_policy"]


def read_registry(path):
    raw = path.read_text(encoding="utf-8-sig")
    if raw.count(START) != 1 or raw.count(END) != 1:
        raise ValueError("inventory must contain exactly one registry block")
    block = raw.split(START)[1].split(END)[0]
    lines = [line.strip() for line in block.splitlines() if line.strip()]
    if len(lines) < 3 or any(not s.startswith("|") or not s.endswith("|") for s in lines):
        raise ValueError("registry must be a nonempty Markdown table")
    cells = lambda line: [c.strip() for c in line.strip("|").split("|")]
    if cells(lines[0]) != COLUMNS or not all(re.fullmatch(r":?-+:?", c) for c in cells(lines[1])):
        raise ValueError("invalid registry header")
    rows, seen = [], set()
    for line in lines[2:]:
        values = cells(line)
        if len(values) != len(COLUMNS) or any(not v for v in values):
            raise ValueError("invalid or empty registry cell")
        row = dict(zip(COLUMNS, values))
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", row["id"]) or row["id"] in seen:
            raise ValueError("invalid or duplicate registry id: " + row["id"])
        if row["kind"] not in {"skill", "library", "cli", "app", "tool"}:
            raise ValueError("unknown resource kind: " + row["kind"])
        if row["install_policy"] not in {"existing", "ask", "hold"}:
            raise ValueError("unknown install policy")
        row["stages"] = row["stages"].split(",")
        if any(not re.fullmatch(r"[a-z][a-z0-9-]*", s) for s in row["stages"]):
            raise ValueError("invalid stage tags")
        seen.add(row["id"])
        rows.append(row)
    return rows


def scalar(frontmatter, key):
    # Lightweight required-field check, not a full YAML/schema validator.
    match = re.search(r"^" + key + r":[ \t]*(.*)$", frontmatter, re.M)
    if not match:
        return ""
    value = match.group(1).strip()
    if value in {"|", ">", "|-", ">-", "|+", ">+"}:
        rest = frontmatter[match.end():].splitlines()
        parts = []
        for line in rest:
            if line and not line[0].isspace():
                break
            parts.append(line.strip())
        return " ".join(parts).strip()
    if value.startswith(('"', "'")):
        if len(value) < 2 or value[-1] != value[0]:
            return ""
        value = value[1:-1]
    if value in {"", "null", "~", "[]", "{}", "false", "true"}:
        return ""
    return value


def probe(row, base):
    result = dict(row, status="", reason="", dependency_status="not_checked",
                  invocation_status="not_invoked")
    if row["kind"] != "skill":
        result.update(status="not_skill", reason="library/CLI/app/tool; not a SKILL.md resource")
        return result
    if row["skill_file"] == "-":
        remote = row["source"].startswith("https://github.com/")
        result.update(status="remote_unverified" if remote else "unlocated",
                      reason="no installed path; repository, exact SKILL.md and license require verification" if remote
                      else "no exact local SKILL.md registered")
        return result
    path = Path(row["skill_file"]).expanduser()
    if not path.is_absolute():
        path = base / path
    result["resolved_path"] = str(path.resolve())
    if path.name != "SKILL.md":
        result.update(status="invalid", reason="expected exact SKILL.md path; wildcards unsupported")
        return result
    try:
        data = path.read_bytes()
        content = data.decode("utf-8-sig").replace("\r\n", "\n")
    except FileNotFoundError:
        result.update(status="missing", reason="registered file does not exist")
        return result
    except (OSError, UnicodeError) as exc:
        result.update(status="unreadable", reason=type(exc).__name__)
        return result
    result["sha256"] = hashlib.sha256(data).hexdigest()
    result["bytes"] = len(data)
    front = re.match(r"\A---\n(.*?)\n---\n(.*)\Z", content, re.S)
    if not front or not front[2].strip():
        result.update(status="invalid", reason="missing frontmatter or instruction body")
        return result
    name, desc = scalar(front[1], "name"), scalar(front[1], "description")
    if not name or not desc:
        result.update(status="invalid", reason="nonempty name and description required")
    elif name != row["name"]:
        result.update(status="name_mismatch", reason="frontmatter differs from registry", actual_name=name)
    else:
        result.update(status="instructions_readable", reason="basic fields and UTF-8 body checked; read full instructions next",
                      description=desc)
    return result


def check(inventory, stages=None, selected=None):
    rows = read_registry(inventory)
    if stages:
        unknown = set(stages) - {s for row in rows for s in row["stages"]}
        if unknown:
            raise ValueError("unknown stages: " + ", ".join(sorted(unknown)))
    if selected:
        unknown = set(selected) - {row["id"] for row in rows}
        if unknown:
            raise ValueError("unregistered ids: " + ", ".join(sorted(unknown)))
    candidates = [r for r in rows if (not stages or set(stages).intersection(r["stages"]))
                  and (not selected or r["id"] in selected)]
    if not candidates:
        raise ValueError("no resources match the combined selection")
    results = [probe(row, inventory.parent) for row in candidates]
    digest = hashlib.sha256(inventory.read_bytes()).hexdigest()
    return {"checked_at_utc": datetime.now(timezone.utc).isoformat(),
            "inventory": str(inventory.resolve()), "inventory_sha256": digest,
            "scope": {"stages": stages or [], "selected": selected or []},
            "notice": "Readability only. Dependencies, license, tools and actual invocation are not certified.",
            "results": results}


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", type=Path, default=ROOT / "research" / "SKILL_INVENTORY.md")
    parser.add_argument("--stage", nargs="+")
    parser.add_argument("--select", nargs="+")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        report = check(args.inventory, args.stage, args.select)
        output = json.dumps(report, ensure_ascii=False, indent=2)
        if args.output:
            if args.output.resolve() == args.inventory.resolve():
                raise ValueError("output must not overwrite the inventory")
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(output + "\n", encoding="utf-8")
        print(output)
        return 0 if all(r["status"] == "instructions_readable" for r in report["results"]) else 1
    except (ValueError, OSError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
