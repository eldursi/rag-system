"""Confluence storage format -> Markdown (ticket 44, D-62). One storage-format fixture per construct
and per macro, through the public converter ``content.page_text``. Expected values are written out
by hand from the spec bullet "Confluence conversion", not recomputed the way the converter does."""
from __future__ import annotations

import unittest

from confluence_export import content
from confluence_export.adapter import ConfluenceAdapter
from confluence_export.models import ConfluencePage, PageSummary

PAGE_URL = "https://x.atlassian.net/wiki/spaces/ENG/pages/1/Runbook"


def page(body: str, version: int = 1) -> ConfluencePage:
    return ConfluencePage(space="ENG", page_id="1", title="Runbook", version=version, url=PAGE_URL, body_html=body)


def body_of(storage: str) -> str:
    """The converted body without the title heading every page starts with."""
    text = content.page_text(page(storage))
    prefix = "# Runbook\n\n"
    assert text.startswith(prefix), text
    return text[len(prefix):]


def macro(name: str, inner: str = "") -> str:
    return f'<ac:structured-macro ac:name="{name}" ac:schema-version="1" ac:macro-id="m1">{inner}</ac:structured-macro>'


def param(name: str, value: str) -> str:
    return f'<ac:parameter ac:name="{name}">{value}</ac:parameter>'


class Constructs(unittest.TestCase):
    def test_headings_keep_their_level(self):
        self.assertEqual(body_of("<h1>One</h1><h2>Two</h2><h3>Three</h3><h6>Six</h6>"),
                         "# One\n\n## Two\n\n### Three\n\n###### Six\n")

    def test_paragraphs_are_separated_by_a_blank_line(self):
        self.assertEqual(body_of("<p>Restart   the\n pod.</p><p>Then wait.</p>"), "Restart the pod.\n\nThen wait.\n")

    def test_table_keeps_cell_boundaries(self):
        storage = (
            "<table><colgroup><col /><col /></colgroup><tbody>"
            "<tr><th><p>Service</p></th><th><p>Port</p></th></tr>"
            "<tr><td><p>payments-api</p></td><td><p>8443</p></td></tr>"
            "<tr><td>a | b</td><td></td></tr>"
            "</tbody></table>"
        )
        self.assertEqual(
            body_of(storage),
            "| Service | Port |\n| --- | --- |\n| payments-api | 8443 |\n| a \\| b |  |\n",
        )

    def test_code_macro_keeps_its_body_in_a_fenced_block_with_language(self):
        storage = macro(
            "code",
            param("language", "bash")
            + "<ac:plain-text-body><![CDATA[kubectl get pods -n payments\n  echo \"<done>\" && exit 0]]></ac:plain-text-body>",
        )
        self.assertEqual(body_of(storage), '```bash\nkubectl get pods -n payments\n  echo "<done>" && exit 0\n```\n')

    def test_code_body_containing_a_fence_gets_a_longer_fence(self):
        storage = macro("code", "<ac:plain-text-body><![CDATA[```\nx\n```]]></ac:plain-text-body>")
        self.assertEqual(body_of(storage), "````\n```\nx\n```\n````\n")

    def test_noformat_macro_is_a_fenced_block_without_language(self):
        storage = macro("noformat", "<ac:plain-text-body><![CDATA[a  b]]></ac:plain-text-body>")
        self.assertEqual(body_of(storage), "```\na  b\n```\n")

    def test_pre_is_a_fenced_block(self):
        self.assertEqual(body_of("<pre>line 1\n  line 2</pre>"), "```\nline 1\n  line 2\n```\n")

    def test_external_link_keeps_its_url(self):
        self.assertEqual(
            body_of('<p>See <a href="https://status.example.com/x">the status page</a> now.</p>'),
            "See [the status page](https://status.example.com/x) now.\n",
        )

    def test_internal_page_link_renders_with_a_resolvable_url(self):
        storage = (
            '<p>Read <ac:link><ri:page ri:content-title="Payments Runbook" />'
            "<ac:plain-text-link-body><![CDATA[the runbook]]></ac:plain-text-link-body></ac:link>.</p>"
        )
        self.assertEqual(
            body_of(storage),
            "Read [the runbook](https://x.atlassian.net/wiki/display/ENG/Payments+Runbook).\n",
        )

    def test_internal_page_link_in_another_space_without_link_text_uses_the_title(self):
        storage = '<p><ac:link><ri:page ri:space-key="OPS" ri:content-title="On-call &amp; escalation" /></ac:link></p>'
        self.assertEqual(
            body_of(storage),
            "[On-call & escalation](https://x.atlassian.net/wiki/display/OPS/On-call+%26+escalation)\n",
        )

    def test_unordered_and_ordered_lists_with_nesting(self):
        storage = "<ul><li>one<ul><li>one.a</li></ul></li><li><p>two</p></li></ul><ol><li>first</li><li>second</li></ol>"
        self.assertEqual(body_of(storage), "- one\n  - one.a\n- two\n\n1. first\n2. second\n")

    def test_inline_code_and_line_break(self):
        self.assertEqual(body_of("<p>Run <code>make</code><br />then go.</p>"), "Run `make`\nthen go.\n")

    def test_image_marker_is_kept(self):
        storage = '<p>Architecture:</p><ac:image><ri:attachment ri:filename="arch.png" /></ac:image>'
        self.assertEqual(body_of(storage), "Architecture:\n\n[image: arch.png]\n")

    def test_task_list(self):
        storage = (
            "<ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>complete</ac:task-status>"
            "<ac:task-body>Drain node</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id>"
            "<ac:task-status>incomplete</ac:task-status><ac:task-body>Reboot</ac:task-body></ac:task></ac:task-list>"
        )
        self.assertEqual(body_of(storage), "- [x] Drain node\n- [ ] Reboot\n")

    def test_script_and_style_are_dropped(self):
        self.assertEqual(body_of("<p>ok</p><script>evil()</script><style>p{}</style>"), "ok\n")

    def test_empty_body_keeps_the_previous_shape(self):
        self.assertEqual(content.page_text(page("")), "# Runbook\n\n\n")


class Macros(unittest.TestCase):
    def test_expand_is_body_text_under_its_title(self):
        storage = macro("expand", param("title", "Rollback steps") + "<ac:rich-text-body><p>Revert the deploy.</p></ac:rich-text-body>")
        self.assertEqual(body_of(storage), "Expand: Rollback steps\n\nRevert the deploy.\n")

    def test_expand_without_title(self):
        storage = macro("expand", "<ac:rich-text-body><p>Hidden.</p></ac:rich-text-body>")
        self.assertEqual(body_of(storage), "Expand:\n\nHidden.\n")

    def test_info_note_warning_tip_panel_are_body_text_under_a_label(self):
        for name, label in (("info", "Info"), ("note", "Note"), ("warning", "Warning"), ("tip", "Tip"), ("panel", "Panel")):
            with self.subTest(name=name):
                storage = macro(name, "<ac:rich-text-body><p>Body of " + name + ".</p></ac:rich-text-body>")
                self.assertEqual(body_of(storage), f"{label}:\n\nBody of {name}.\n")

    def test_panel_title_goes_in_the_label(self):
        storage = macro("warning", param("title", "Do not restart") + "<ac:rich-text-body><p>Data loss.</p></ac:rich-text-body>")
        self.assertEqual(body_of(storage), "Warning: Do not restart\n\nData loss.\n")

    def test_include_is_a_placeholder_with_the_page_title(self):
        storage = macro("include", param("", '<ac:link><ri:page ri:content-title="Shared glossary" /></ac:link>'))
        self.assertEqual(body_of(storage), "[include: Shared glossary]\n")

    def test_excerpt_include_is_a_placeholder_with_the_page_title(self):
        storage = macro("excerpt-include", param("", '<ac:link><ri:page ri:content-title="Service list" /></ac:link>'))
        self.assertEqual(body_of(storage), "[excerpt-include: Service list]\n")

    def test_jira_is_a_placeholder_with_the_issue_key(self):
        storage = "<p>Tracked in " + macro("jira", param("server", "System JIRA") + param("key", "PAY-123")) + ".</p>"
        self.assertEqual(body_of(storage), "Tracked in [jira: PAY-123].\n")

    def test_jira_query_is_a_placeholder_with_the_query(self):
        storage = macro("jira", param("jqlQuery", "project = PAY"))
        self.assertEqual(body_of(storage), "[jira: project = PAY]\n")

    def test_user_mention_is_a_placeholder(self):
        storage = '<p>Ask <ac:link><ri:user ri:account-id="5b10ac8d82e05b22cc7d4ef5" /></ac:link>.</p>'
        self.assertEqual(body_of(storage), "Ask [user: 5b10ac8d82e05b22cc7d4ef5].\n")

    def test_status_is_a_placeholder_with_its_title(self):
        storage = "<p>State: " + macro("status", param("colour", "Green") + param("title", "DONE")) + "</p>"
        self.assertEqual(body_of(storage), "State: [status: DONE]\n")

    def test_attachment_macros_are_placeholders(self):
        self.assertEqual(body_of(macro("attachments", param("upload", "false"))), "[attachments]\n")
        storage = macro("view-file", param("name", '<ri:attachment ri:filename="runbook.pdf" />'))
        self.assertEqual(body_of(storage), "[attachment: runbook.pdf]\n")

    def test_attachment_link_is_a_placeholder(self):
        storage = '<p><ac:link><ri:attachment ri:filename="topology.pdf" /></ac:link></p>'
        self.assertEqual(body_of(storage), "[attachment: topology.pdf]\n")

    def test_unknown_macro_with_rich_body_keeps_its_body(self):
        storage = macro("details", "<ac:rich-text-body><p>Owner: payments team</p></ac:rich-text-body>")
        self.assertEqual(body_of(storage), "[macro: details]\n\nOwner: payments team\n")

    def test_unknown_macro_with_plain_body_keeps_its_body(self):
        storage = macro("mermaid", "<ac:plain-text-body><![CDATA[graph TD\n  A-->B]]></ac:plain-text-body>")
        self.assertEqual(body_of(storage), "[macro: mermaid]\n\ngraph TD\n  A-->B\n")

    def test_unknown_macro_without_body_is_named(self):
        self.assertEqual(body_of(macro("toc", param("maxLevel", "3"))), "[macro: toc]\n")

    def test_old_style_ac_macro_is_handled_like_structured_macro(self):
        storage = '<ac:macro ac:name="code"><ac:plain-text-body><![CDATA[x = 1]]></ac:plain-text-body></ac:macro>'
        self.assertEqual(body_of(storage), "```\nx = 1\n```\n")


class Determinism(unittest.TestCase):
    STORAGE = (
        "<h2>Ports</h2><table><tbody><tr><th>Service</th><th>Port</th></tr>"
        "<tr><td>payments-api</td><td>8443</td></tr></tbody></table>"
        + macro("code", param("language", "python") + "<ac:plain-text-body><![CDATA[print('hi')]]></ac:plain-text-body>")
        + macro("info", "<ac:rich-text-body><ul><li>a</li></ul></ac:rich-text-body>")
    )

    def test_same_input_gives_the_same_bytes(self):
        first = content.page_text(page(self.STORAGE)).encode("utf-8")
        second = content.page_text(page(self.STORAGE)).encode("utf-8")
        self.assertEqual(first, second)
        self.assertEqual(
            first.decode("utf-8"),
            "# Runbook\n\n## Ports\n\n| Service | Port |\n| --- | --- |\n| payments-api | 8443 |\n\n"
            "```python\nprint('hi')\n```\n\nInfo:\n\n- a\n",
        )

    def test_unchanged_page_is_byte_identical_through_the_adapter(self):
        stored = page(self.STORAGE)

        class OnePage:  # the source returns the same stored page every time
            def read_page(self, _summary):
                return stored

        adapter = ConfluenceAdapter(source=OnePage())
        listed = PageSummary(stored.space, stored.page_id, stored.version, stored.parent_id, stored.title)
        first = adapter.fetch(listed)
        second = adapter.fetch(listed)
        self.assertEqual(first.body.encode("utf-8"), second.body.encode("utf-8"))
        self.assertEqual(first.sidecar, second.sidecar)


if __name__ == "__main__":
    unittest.main()
