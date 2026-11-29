"""Import local plain-text documents into a reviewable manifest."""

from __future__ import annotations

from pathlib import Path

from . import audit, validate

METADATA = {"id", "topic", "effective_from", "effective_to", "supersedes", "title"}
REQUIRED = ("topic", "effective_from")


def parse_document(path: Path, base: Path) -> tuple[dict, list[dict]]:
    raw = path.read_text(encoding="utf-8-sig")
    relative = path.relative_to(base).as_posix()
    meta = {}
    issues = []
    body = raw
    if raw.startswith("---\n"):
        header, separator, body = raw[4:].partition("\n---\n")
        if not separator:
            raise ValueError(f"unterminated metadata block: {relative}")
        for line_number, line in enumerate(header.splitlines(), start=2):
            if not line.strip():
                continue
            key, colon, value = line.partition(":")
            key = key.strip()
            if not colon or not key:
                raise ValueError(f"invalid metadata in {relative}:{line_number}: {line}")
            if key not in METADATA:
                raise ValueError(f"unknown metadata key in {relative}:{line_number}: {key}")
            if key in meta:
                raise ValueError(f"duplicate metadata key in {relative}:{line_number}: {key}")
            meta[key] = value.strip()
    elif raw.startswith("---"):
        raise ValueError(f"metadata must start with --- on its own line: {relative}")
    if not body.strip():
        raise ValueError(f"empty document: {relative}")
    meta.setdefault("id", path.relative_to(base).with_suffix("").as_posix().replace("/", "-"))
    for key in REQUIRED:
        if not meta.get(key):
            issues.append({"type": "missing_metadata", "source": relative, "field": key})
    return {**meta, "text": body.strip(), "source": relative}, issues


def import_directory(directory: Path) -> dict:
    directory = Path(directory)
    if not directory.is_dir():
        raise ValueError(f"not a directory: {directory}")
    files = sorted(path for path in directory.rglob("*") if path.is_file() and path.suffix.lower() in {".md", ".txt"})
    if not files:
        raise ValueError("no Markdown or text documents found")
    documents, issues = [], []
    for path in files:
        document, document_issues = parse_document(path, directory)
        documents.append(document)
        issues.extend(document_issues)
    if not issues:
        validate(documents)
        issues.extend(audit(documents))
    return {"documents": documents, "review": {"required": bool(issues), "issues": issues}}
