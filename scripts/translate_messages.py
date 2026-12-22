#!/usr/bin/env python3
"""Exchange WebExtension messages.json with Qt TS and gettext PO (stdlib only)."""

import argparse
from collections import Counter
from copy import deepcopy
import json
import os
from pathlib import Path
import re
import tempfile
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
LOCALES = ROOT / "firefox" / "_locales"
TOKENS = re.compile(r"\$\$+|\$[A-Za-z0-9_@]+\$|\$[1-9][0-9]*")


def locale_name(value):
    if not re.fullmatch(r"[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*", value):
        raise ValueError(f"Invalid locale: {value!r}")
    parts = value.replace("-", "_").split("_")
    return "_".join([parts[0].lower()] + [
        part.upper() if len(part) == 2 else part.title() if len(part) == 4 else part
        for part in parts[1:]
    ])


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def read_catalog(path):
    data = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_object)
    if not isinstance(data, dict):
        raise ValueError(f"Expected a JSON object: {path}")
    for key, entry in data.items():
        if not isinstance(entry, dict) or not isinstance(entry.get("message"), str):
            raise ValueError(f"Invalid message entry: {key}")
    return data


def write_atomic(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n",
                                         dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(text)
        os.replace(temporary, path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def notes(entry):
    result = [entry["description"]] if entry.get("description") else []
    if entry.get("placeholders"):
        result.append("Keep placeholder names unchanged; they may be reordered: " +
                      ", ".join(f"${name}$" for name in entry["placeholders"]))
    result.append("Preserve meaningful leading/trailing whitespace and line breaks.")
    return "\n".join(result)


def export_ts(catalog, source_locale, target_locale):
    root = ET.Element("TS", version="2.1", sourcelanguage=source_locale, language=target_locale)
    for key, entry in catalog.items():
        # Keep the key in both fields: tools may discard IDs but retain contexts.
        context = ET.SubElement(root, "context")
        ET.SubElement(context, "name").text = key
        message = ET.SubElement(context, "message", id=key)
        ET.SubElement(message, "source").text = entry["message"]
        ET.SubElement(message, "extracomment").text = notes(entry)
        ET.SubElement(message, "translation", type="unfinished")
    ET.indent(root, space="  ")
    return '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE TS>\n' + ET.tostring(root, encoding="unicode") + "\n"


def po_quote(value):
    # JSON uses compatible escapes for the characters used by these catalogs.
    return json.dumps(value, ensure_ascii=False)


def export_po(catalog, source_locale, target_locale):
    header = ("Project-Id-Version: openkylin-browser-ai\n"
              f"Language: {target_locale}\n"
              f"X-Source-Language: {source_locale}\n"
              "MIME-Version: 1.0\n"
              "Content-Type: text/plain; charset=UTF-8\n"
              "Content-Transfer-Encoding: 8bit\n")
    lines = ['msgid ""', 'msgstr ""'] + [po_quote(line) for line in header.splitlines(keepends=True)]
    for key, entry in catalog.items():
        lines += [""] + ["#. " + line for line in notes(entry).splitlines()]
        lines += ["msgctxt " + po_quote(key), "msgid " + po_quote(entry["message"]), 'msgstr ""']
    return "\n".join(lines) + "\n"


def xml_text(element):
    if element is None:
        return ""
    result = element.text or ""
    for child in element:
        if child.tag != "byte":
            raise ValueError(f"Unsupported TS element: {child.tag} (plural/variant messages cannot map to JSON)")
        value = child.get("value", "")
        result += chr(int(value[1:], 16) if value.startswith("x") else int(value))
        result += child.tail or ""
    return result


def import_ts(text):
    if re.search(r"<!ENTITY\b", text, re.I):
        raise ValueError("TS entity declarations are not supported")
    root = ET.fromstring(text)
    if root.tag != "TS":
        raise ValueError("Expected a Qt Linguist <TS> document")
    records = []
    messages = [(m, "") for m in root.findall("message")]
    for context in root.findall("context"):
        messages.extend((m, context.findtext("name", "")) for m in context.findall("message"))
    for message, context in messages:
        translation = message.find("translation")
        status = translation.get("type", "") if translation is not None else "unfinished"
        if status in {"obsolete", "vanished"}:
            continue
        if message.get("numerus", "no") != "no":
            raise ValueError("TS plural messages cannot map to WebExtension messages.json")
        key = message.get("id") or context
        records.append((key, xml_text(message.find("source")), xml_text(translation), status == "unfinished"))
    return root.get("sourcelanguage"), root.get("language"), records


def po_unquote(value, line_number):
    # PO strings use C escapes, not Python/JSON semantics. Decode explicitly so
    # Unicode and literal backslashes survive third-party line wrapping.
    if not re.fullmatch(r'"(?:[^"\\]|\\.)*"', value):
        raise ValueError(f"Invalid PO string at line {line_number}")
    escapes = {"a": "\a", "b": "\b", "f": "\f", "n": "\n", "r": "\r",
               "t": "\t", "v": "\v", "\\": "\\", '"': '"'}
    def decode(match):
        escape = match.group()[1:]
        if escape not in escapes:
            raise ValueError(f"Unsupported PO escape {match.group()!r} at line {line_number}")
        return escapes[escape]
    return re.sub(r"\\.", decode, value[1:-1])


def import_po(text):
    entries, fields, flags = [], {}, set()
    current = None

    def finish():
        nonlocal fields, flags, current
        if fields:
            if "msgid" not in fields or "msgstr" not in fields:
                raise ValueError("PO entry is missing msgid or msgstr")
            entries.append((fields, flags))
        fields, flags, current = {}, set(), None

    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            finish()
        elif line.startswith("#"):
            if "msgstr" in fields:
                finish()
            if line.startswith("#,"):
                flags.update(part.strip() for part in line[2:].split(","))
            # Includes obsolete (#~) entries and previous (#|) source text.
        elif line.startswith('"'):
            if current is None:
                raise ValueError(f"Orphan PO continuation at line {number}")
            fields[current] += po_unquote(line, number)
        else:
            match = re.fullmatch(r"(msgctxt|msgid|msgstr)\s+(.*)", line)
            if not match:
                raise ValueError(f"Unsupported PO syntax at line {number}; plural entries are not supported")
            field, value = match.groups()
            if field in {"msgctxt", "msgid"} and "msgstr" in fields:
                finish()
            if field in fields:
                raise ValueError(f"Duplicate PO field {field} at line {number}")
            fields[field] = po_unquote(value, number)
            current = field
    finish()
    headers, records = {}, []
    header_seen = False
    for fields, flags in entries:
        if fields["msgid"] == "" and "msgctxt" not in fields:
            if header_seen:
                raise ValueError("Duplicate PO header")
            header_seen = True
            for line in fields["msgstr"].splitlines():
                name, separator, value = line.partition(":")
                if separator:
                    headers[name.lower()] = value.strip()
        else:
            records.append((fields.get("msgctxt", ""), fields["msgid"], fields["msgstr"], "fuzzy" in flags))
    content_type = headers.get("content-type", "")
    if "charset=" in content_type.lower() and not re.search(r"charset=utf-8\b", content_type, re.I):
        raise ValueError("PO files must use UTF-8 encoding")
    return headers.get("x-source-language"), headers.get("language"), records


def validate_translation(key, source, translated):
    expected = Counter(TOKENS.findall(source))
    actual = Counter(TOKENS.findall(translated))
    if actual != expected:
        raise ValueError(f"{key}: placeholders changed; expected {dict(expected)}, got {dict(actual)}")


def merge_translations(source, existing, records, allow_incomplete=False, include_unfinished=False):
    translated, seen = {}, set()
    for key, original, value, unfinished in records:
        if not key or key not in source:
            raise ValueError(f"Unknown or missing message key: {key!r}; keep TS IDs/contexts or PO msgctxt")
        if key in seen:
            raise ValueError(f"Duplicate message key: {key}")
        seen.add(key)
        if original != source[key]["message"]:
            raise ValueError(f"{key}: source text has changed; export a fresh translation file")
        if not value.strip() or (unfinished and not include_unfinished):
            continue
        validate_translation(key, original, value)
        translated[key] = value
    missing = [key for key in source if key not in translated]
    if missing and not allow_incomplete:
        raise ValueError(f"{len(missing)} missing/empty/unfinished translations (e.g. {', '.join(missing[:3])}). "
                         "Finish them or use --allow-incomplete; reviewed drafts can use --include-unfinished.")
    result = {}
    for key, entry in source.items():
        value = translated.get(key)
        if value is None and key in existing:
            value = existing[key]["message"]
            if not value.strip():
                continue
            validate_translation(key, entry["message"], value)
        if value is not None:
            result[key] = deepcopy(entry)
            result[key]["message"] = value
    return result, len(translated), len(missing)


def resolve_locale(explicit, embedded, label):
    if explicit and embedded and locale_name(explicit) != locale_name(embedded):
        raise ValueError(f"{label} locale mismatch: argument={explicit}, file={embedded}")
    value = explicit or embedded
    if not value:
        raise ValueError(f"Missing {label} locale; provide " + ("--locale" if label == "target" else "--source-locale"))
    return locale_name(value)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser("export", help="Export all source messages for translation")
    export.add_argument("--source-locale", default="en", help="Source catalog (default: en; Chinese: zh_CN)")
    export.add_argument("--locale", required=True, help="Target locale, e.g. ar, de, pt-BR")
    export.add_argument("--format", choices=["ts", "po", "both"], default="both")
    export.add_argument("--output-dir", type=Path, default=ROOT / "dist" / "translations")
    export.add_argument("--force", action="store_true", help="Overwrite existing export files")
    load = commands.add_parser("import", help="Import a translated .ts or .po file")
    load.add_argument("--input", type=Path, required=True)
    load.add_argument("--locale", help="Target locale; normally read from the translation file")
    load.add_argument("--source-locale", help="Source locale; normally read from the translation file")
    load.add_argument("--output", type=Path, help="Write to an alternate messages.json for review")
    load.add_argument("--allow-incomplete", action="store_true", help="Keep existing translations; omit other missing keys")
    load.add_argument("--include-unfinished", action="store_true", help="Accept nonempty TS unfinished / PO fuzzy translations")
    args = parser.parse_args(argv)
    try:
        if args.command == "export":
            source_locale, target_locale = locale_name(args.source_locale), locale_name(args.locale)
            catalog = read_catalog(LOCALES / source_locale / "messages.json")
            formats = ["ts", "po"] if args.format == "both" else [args.format]
            outputs = [(args.output_dir / f"{target_locale}.{fmt}", fmt) for fmt in formats]
            for path, _ in outputs:
                if path.exists() and not args.force:
                    raise ValueError(f"Export already exists: {path}; choose another --output-dir or use --force")
            for path, fmt in outputs:
                content = (export_ts if fmt == "ts" else export_po)(catalog, source_locale, target_locale)
                write_atomic(path, content)
                print(f"Exported {len(catalog)} messages ({source_locale} -> {target_locale}): {path}")
        else:
            suffix = args.input.suffix.lower()
            if suffix not in {".ts", ".po"}:
                raise ValueError("Input must be a Qt .ts or gettext .po file")
            text = args.input.read_text(encoding="utf-8-sig")
            embedded_source, embedded_target, records = (import_ts if suffix == ".ts" else import_po)(text)
            source_locale = resolve_locale(args.source_locale, embedded_source, "source")
            target_locale = resolve_locale(args.locale, embedded_target, "target")
            source_path = LOCALES / source_locale / "messages.json"
            target_path = LOCALES / target_locale / "messages.json"
            output = args.output or target_path
            if output.resolve() == source_path.resolve():
                raise ValueError("Import must not overwrite its source catalog; use --output for a round-trip check")
            source = read_catalog(source_path)
            existing = read_catalog(target_path) if target_path.exists() else {}
            result, imported, missing = merge_translations(source, existing, records,
                                                           args.allow_incomplete, args.include_unfinished)
            write_atomic(output, json.dumps(result, ensure_ascii=False, indent=2) + "\n")
            print(f"Imported {imported}/{len(source)} translations: {output}")
            if missing:
                print(f"Kept {len(result) - imported} existing translations; omitted {len(source) - len(result)} keys for Firefox fallback.")
    except (ValueError, OSError, ET.ParseError) as error:
        parser.exit(1, f"Error: {error}\n")


if __name__ == "__main__":
    main()
