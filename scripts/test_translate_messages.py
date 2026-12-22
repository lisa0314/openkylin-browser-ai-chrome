#!/usr/bin/env python3
"""Translation interchange tests; run directly or through npm test."""

from contextlib import redirect_stdout, redirect_stderr
from copy import deepcopy
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

import translate_messages as bridge


class TranslationTests(unittest.TestCase):
    def setUp(self):
        self.source = {
            "first": {"message": ' Same "text" <b>&</b>\\path\n$arg1$ $arg2$ ',
                      "description": "Context\nSecond line", "placeholders": {
                          "arg1": {"content": "$1", "example": "Title"},
                          "arg2": {"content": "$2"}}},
            "duplicate": {"message": ' Same "text" <b>&</b>\\path\n$arg1$ $arg2$ ',
                          "placeholders": {"arg1": {"content": "$1"}, "arg2": {"content": "$2"}}},
        }

    def translated_file(self, fmt, source, target, source_locale="en", target_locale="ar"):
        if fmt == "ts":
            tree = ET.fromstring(bridge.export_ts(source, source_locale, target_locale))
            for message in tree.findall("context/message"):
                translation = message.find("translation")
                translation.attrib.clear()
                translation.text = target[message.get("id")]["message"]
            return ET.tostring(tree, encoding="unicode")
        text = bridge.export_po(source, source_locale, target_locale)
        # Model a PO editor: retain the header and wrap each translated string.
        blocks = text.split("\n\n")
        for index, key in enumerate(source, 1):
            value = target[key]["message"]
            wrapped = "\n".join(bridge.po_quote(part) for part in value.splitlines(keepends=True))
            blocks[index] = blocks[index].replace('msgstr ""', 'msgstr ""\n' + wrapped)
        return "\n\n".join(blocks)

    def test_full_real_catalog_round_trip_both_formats_and_source_languages(self):
        target = bridge.read_catalog(bridge.LOCALES / "zh_TW/messages.json")
        for source_locale in ("en", "zh_CN"):
            source = bridge.read_catalog(bridge.LOCALES / source_locale / "messages.json")
            for fmt in ("ts", "po"):
                with self.subTest(source=source_locale, format=fmt):
                    text = self.translated_file(fmt, source, target, source_locale, "zh_TW")
                    language, locale, records = getattr(bridge, "import_" + fmt)(text)
                    result, imported, missing = bridge.merge_translations(source, {}, records)
                    self.assertEqual((language, locale), (source_locale, "zh_TW"))
                    self.assertEqual(result, target)
                    self.assertEqual((imported, missing), (len(source), 0))

    def test_arabic_escaping_whitespace_duplicate_sources_and_reordered_parameters(self):
        target = deepcopy(self.source)
        target["first"]["message"] = ' العربية "نص" <b>&</b>\\path\n$arg2$ $arg1$ '
        target["duplicate"]["message"] = "另一个译文 $arg1$ $arg2$"
        for fmt in ("ts", "po"):
            text = self.translated_file(fmt, self.source, target)
            records = getattr(bridge, "import_" + fmt)(text)[2]
            self.assertEqual(bridge.merge_translations(self.source, {}, records)[0], target)

    def test_unfinished_fuzzy_empty_and_obsolete(self):
        for fmt in ("ts", "po"):
            text = self.translated_file(fmt, self.source, self.source)
            if fmt == "ts":
                text = text.replace("<translation>", '<translation type="unfinished">')
                text = text.replace("</TS>", '<message id="removed"><source>Old</source>'
                                    '<translation type="obsolete">Old</translation></message></TS>')
            else:
                text = text.replace("msgctxt ", "#, fuzzy\nmsgctxt ")
                text += '\n#~ msgctxt "removed"\n#~ msgid "Old"\n#~ msgstr "Old"\n'
            records = getattr(bridge, "import_" + fmt)(text)[2]
            with self.assertRaisesRegex(ValueError, "unfinished"):
                bridge.merge_translations(self.source, {}, records)
            self.assertEqual(bridge.merge_translations(self.source, {}, records, include_unfinished=True)[0], self.source)
            self.assertEqual(bridge.merge_translations(self.source, {}, records, allow_incomplete=True)[0], {})
        records = [(key, entry["message"], "", False) for key, entry in self.source.items()]
        existing = {"first": self.source["first"]}
        self.assertEqual(bridge.merge_translations(self.source, existing, records, True)[0], existing)

    def test_bad_keys_stale_sources_and_placeholders(self):
        original = self.source["first"]["message"]
        record = ("first", original, original, False)
        cases = [([record, record], "Duplicate"),
                 ([("unknown", original, original, False)], "Unknown"),
                 ([("first", "old", original, False)], "source text"),
                 ([("first", original, "$arg1$", False)], "placeholders"),
                 ([("first", original, original + "$extra$", False)], "placeholders")]
        for records, error in cases:
            with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                bridge.merge_translations(self.source, {}, records, allow_incomplete=True)
        with self.assertRaisesRegex(ValueError, "placeholders"):
            bridge.validate_translation("direct", "$1 $$", "$2 $$")

    def test_ts_context_fallback_and_byte_entities(self):
        text = ('<TS language="ar" sourcelanguage="en"><context><name>key</name>'
                '<message><source>A<byte value="x9"/>B</source>'
                '<translation>C<byte value="9"/>D</translation></message></context></TS>')
        self.assertEqual(bridge.import_ts(text)[2], [("key", "A\tB", "C\tD", False)])

    def test_malformed_and_unsupported_files(self):
        for text in ['msgid "a"\n', 'msgid "a"\nmsgstr "b"\nmsgstr "c"',
                     'msgid "a"\nmsgid_plural "b"\nmsgstr[0] "c"',
                     'msgid "a"\nmsgstr "broken', '"orphan"',
                     'msgid "a"\nmsgstr "\\q"']:
            with self.subTest(po=text), self.assertRaises(ValueError):
                bridge.import_po(text)
        for text in ['<wrong/>', '<!DOCTYPE TS [<!ENTITY a "A">]><TS/>',
                     '<TS><message numerus="yes"/></TS>',
                     '<TS><message><translation><lengthvariant>A</lengthvariant></translation></message></TS>']:
            with self.subTest(ts=text), self.assertRaises(ValueError):
                bridge.import_ts(text)

    def test_cli_export_import_atomic_failure_and_language_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            locales = root / "_locales"
            bridge.write_atomic(locales / "en/messages.json", json.dumps(self.source))
            target = deepcopy(self.source)
            target["first"]["message"] = "مرحبا $arg2$ $arg1$"
            with patch.object(bridge, "LOCALES", locales), redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                bridge.main(["export", "--locale", "ar", "--output-dir", str(root)])
                self.assertTrue((root / "ar.ts").exists())
                self.assertTrue((root / "ar.po").exists())
                with self.assertRaises(SystemExit):
                    bridge.main(["export", "--locale", "ar", "--output-dir", str(root)])
                for fmt in ("ts", "po"):
                    path = root / ("ar." + fmt)
                    path.write_text("\ufeff" + self.translated_file(fmt, self.source, target), encoding="utf-8")
                    bridge.main(["import", "--input", str(path)])
                    output = locales / "ar/messages.json"
                    self.assertEqual(bridge.read_catalog(output), target)
                    previous = output.read_bytes()
                    with self.assertRaises(SystemExit):
                        bridge.main(["import", "--input", str(path), "--locale", "de"])
                    path.write_text(self.translated_file(fmt, self.source, target).replace("مرحبا $arg2$", "مرحبا"), encoding="utf-8")
                    with self.assertRaises(SystemExit):
                        bridge.main(["import", "--input", str(path)])
                    self.assertEqual(output.read_bytes(), previous)
                self.assertEqual(bridge.locale_name("pt-br"), "pt_BR")
                with self.assertRaises(ValueError):
                    bridge.locale_name("../ar")
                with self.assertRaises(ValueError):
                    bridge.resolve_locale(None, None, "target")


if __name__ == "__main__":
    unittest.main()
