#  IRIS Source Code
#  Copyright (C) 2026 - iris-ng
#
#  This program is free software; you can redistribute it and/or
#  modify it under the terms of the GNU Lesser General Public
#  License as published by the Free Software Foundation; either
#  version 3 of the License, or (at your option) any later version.
#
#  This program is distributed in the hope that it will be useful,
#  but WITHOUT ANY WARRANTY; without even the implied warranty of
#  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
#  Lesser General Public License for more details.
#
#  You should have received a copy of the GNU Lesser General Public License
#  along with this program; if not, write to the Free Software Foundation,
#  Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.

"""The AI features and their system prompts (iris-ng, GitHub #37: custom prompts).

ONE list, import-free: Settings -> AI Prompts, the per-feature backend table on Server settings, the prompt loader
(`prompt_store.load_prompt`) and the suite all read it. A prompt's key is its file's stem under
`resources/ai_prompts/` - the shipped default, which stays in the image; a customization is an `ai_prompt` row.

FEATURES are the keys `build_default_client(feature=...)` resolves a backend for (`ai_feature_overrides`), in the
order the Server settings table shows them. Each prompt sits under the feature whose backend runs it: the summary's
review questions run on the verifier's backend, so they sit under the verifier.

REPLY_TOKENS: per prompt, the keys / markers the feature's reply parser reads that the default prompt names. Saving
an edited prompt that no longer mentions one of them asks for confirmation first (the reply could no longer be
read). Empty = the reply is used as prose.
"""

# (feature key, label) - the per-feature backend table's rows, in its order.
FEATURES = (
    ('case_summary',            'Case Summary (exec panel)'),
    ('case_summary_verifier',   'Case Summary verifier (claim checks)'),
    ('case_chat',               'Case Chat assistant'),
    ('event_analysis',          'Per-event analysis drawer'),
    ('asset_profile',           'Asset profile (Assets tab)'),
    ('ioc_profile',             'Indicator profile (IOC tab)'),
    ('attack_suggester',        'ATT&CK + UKC suggester'),
    ('ioc_extractor',           'IOC extraction from notes'),
    ('ioc_dedup',               'IOC deduplication pass (IOC tab)'),
    ('tag_suggester',           'Tag suggester'),
    ('evidence_type_suggester', 'Evidence-type suggester'),
    ('case_template_suggester', 'Case-template suggester (alert escalation)'),
    ('timeline_analysis',       'Timeline analysis panel'),
    ('working_event_explainer', 'Working-event Explain pill'),
    ('cluster_narrative',       'Cluster narrative (Correlation tab)'),
    ('mail_triage',             'Mail-ingest triage (severity + IOCs)'),
    ('alert_cluster_triage',    'Alert-cluster triage narrative'),
    ('sitrep_draft',            'War-room SitRep draft'),
    ('room_summary',            'War-room operational summary (Summary tab)'),
    ('ics_draft',               'War-room ICS forms AI pass'),
    ('task_suggester',          'Task suggester (Tasks tab)'),
    ('graph_suggester',         'Relation suggester (Graph tab)'),
    ('ai_workflows',            'AI workflows (AI steps)'),
)

# (prompt key = file stem, feature key, label) - grouped by feature, in the order the page lists them.
PROMPTS = (
    ('case_summary_notes',              'case_summary',            'Specialist: notes'),
    ('case_summary_timeline',           'case_summary',            'Specialist: timeline'),
    ('case_summary_iocs',               'case_summary',            'Specialist: IOCs'),
    ('case_summary_assets',             'case_summary',            'Specialist: assets'),
    ('case_summary_evidence',           'case_summary',            'Specialist: evidence'),
    ('case_summary_writer',             'case_summary',            'Writer (the summary and its claims)'),
    ('case_summary_verifier_claims',    'case_summary_verifier',   'Verifier: each claim'),
    ('case_summary_verifier_document',  'case_summary_verifier',   'Verifier: the whole summary'),
    ('case_summary_questions',          'case_summary_verifier',   'Review questions'),
    ('case_chat',                       'case_chat',               'Summary tab (and any tab without its own)'),
    ('case_chat_notes',                 'case_chat',               'Notes tab'),
    ('case_chat_timeline',              'case_chat',               'Timeline tab'),
    ('case_chat_ioc',                   'case_chat',               'IOC tab'),
    ('case_chat_assets',                'case_chat',               'Assets tab'),
    ('case_chat_tasks',                 'case_chat',               'Tasks tab'),
    ('case_chat_evidence',              'case_chat',               'Evidence tab'),
    ('case_chat_followups',             'case_chat',               'Follow-up questions (added to every chat prompt)'),
    ('event_analysis',                  'event_analysis',          'System prompt'),
    ('asset_profile',                   'asset_profile',           'System prompt'),
    ('ioc_profile',                     'ioc_profile',             'System prompt'),
    ('attack_suggester',                'attack_suggester',        'System prompt'),
    ('ioc_extractor',                   'ioc_extractor',           'System prompt'),
    ('ioc_dedup',                       'ioc_dedup',               'System prompt'),
    ('tag_suggester',                   'tag_suggester',           'System prompt'),
    ('evidence_type_suggester',         'evidence_type_suggester', 'System prompt'),
    ('case_template_suggester',         'case_template_suggester', 'System prompt'),
    ('timeline_analysis',               'timeline_analysis',       'System prompt'),
    ('working_event_explainer',         'working_event_explainer', 'System prompt'),
    ('cluster_narrative',               'cluster_narrative',       'System prompt'),
    ('mail_triage',                     'mail_triage',             'System prompt'),
    ('alert_cluster_triage',            'alert_cluster_triage',    'System prompt'),
    ('sitrep_draft',                    'sitrep_draft',            'System prompt'),
    ('room_summary',                    'room_summary',            'System prompt'),
    ('ics_draft',                       'ics_draft',               'System prompt'),
    ('task_suggester',                  'task_suggester',          'System prompt'),
    ('graph_suggester',                 'graph_suggester',         'System prompt'),
    ('ai_workflow_step',                'ai_workflows',            'AI step (each step adds its instructions and reply fields)'),
)

# Shipped prompt files no code loads (not offered): the single-call executive summary's prompt, replaced by the
# specialists + writer of the verified summary (v2.8.0).
UNUSED_PROMPT_FILES = ('case_summary.md',)

REPLY_TOKENS = {
    'alert_cluster_triage':           ('narrative',),
    'attack_suggester':               ('techniques', 'id', 'confidence', 'ukc_phase', 'number'),
    'case_template_suggester':        ('template_id', 'confidence'),
    'cluster_narrative':              ('narrative',),
    'evidence_type_suggester':        ('type_id', 'confidence'),
    'ics_draft':                      ('ics_201', 'ics_202', 'ics_203', 'ics_204', 'ics_209'),
    'ioc_dedup':                      ('pairs', 'a', 'b', 'confidence'),
    'ioc_extractor':                  ('iocs', 'value', 'type', 'confidence'),
    'mail_triage':                    ('severity', 'classification', 'confidence'),
    'room_summary':                   ('situation',),
    'sitrep_draft':                   ('situation',),
    'tag_suggester':                  ('tags', 'tag', 'confidence'),
    'task_suggester':                 ('suggestions', 'title'),
    'graph_suggester':                ('suggestions', 'source', 'target', 'type'),
    'case_summary_notes':             ('summary',),
    'case_summary_timeline':          ('summary', 'key_events', 'event_id', 'date', 'description'),
    'case_summary_iocs':              ('summary',),
    'case_summary_assets':            ('summary', 'asset_status', 'asset_id', 'status', 'Confirmed compromised',
                                       'Suspected compromised', 'Under investigation'),
    'case_summary_evidence':          ('summary', 'coverage', 'integrity_notes'),
    'case_summary_writer':            ('claims', 'section', 'text'),
    'case_summary_verifier_claims':   ('verdicts',),
    'case_summary_verifier_document': ('contradictions', 'patterns'),
    'case_summary_questions':         ('questions',),
    'case_chat_followups':            ('<<<FOLLOWUPS>>>',),
}

MAX_PROMPT_CHARS = 100_000
VERSION_ACTIONS = ('save', 'restore', 'revert')

FEATURE_LABELS = dict(FEATURES)
PROMPT_KEYS = tuple(p[0] for p in PROMPTS)
PROMPT_FEATURE = {p[0]: p[1] for p in PROMPTS}
PROMPT_LABEL = {p[0]: p[2] for p in PROMPTS}


def prompts_of(feature: str) -> list:
    """The prompt keys of a feature, in page order."""
    return [p[0] for p in PROMPTS if p[1] == feature]


def is_prompt_key(key) -> bool:
    return isinstance(key, str) and key in PROMPT_FEATURE


def _identifier(token: str) -> bool:
    return token.replace('_', '').isalnum() and token.isascii()


def token_present(token: str, content: str) -> bool:
    """A key counts only as written in a prompt's format description - quoted or in backticks ("a", `a`, 'a'), so a
    short key in prose ("a", "id", "type") is no mention; a marker or a fixed value (anything but letters, digits,
    underscores) counts anywhere. Case-sensitive."""
    if _identifier(token):
        return any(q + token + q in content for q in ('"', '`', "'"))
    return token in content


def missing_tokens(key: str, content: str) -> list:
    """The reply tokens of `key` that `content` no longer mentions, in registry order."""
    return [t for t in REPLY_TOKENS.get(key, ()) if not token_present(t, content)]
