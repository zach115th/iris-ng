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

"""Ready-made requests for receivers people ask for, and what the editor offers to write one's own (iris-ng 2026-12-14).

A preset fills the editor in and can be changed freely afterwards: nothing is linked to it. Its template is JSON with
the variables inside the strings, which `render.py` fills in value by value - no value can break it. Import-free.
"""

import json


def _t(tree):
    return json.dumps(tree, indent=2, ensure_ascii=False)


PRESETS = (
    {
        'key': 'slack', 'label': 'Slack', 'method': 'POST', 'content_type': 'application/json', 'auth_type': 'none',
        'help': 'An incoming webhook of a Slack app. Its address holds the key.',
        'url_example': 'https://hooks.slack.com/services/...',
        'body_template': _t({'text': '{{ summary_slack }}', 'blocks': [
            {'type': 'section', 'text': {'type': 'mrkdwn',
                                         'text': '*{{ event_label | slack }}*\n{{ summary_slack }}'}},
            {'type': 'context', 'elements': [
                {'type': 'mrkdwn', 'text': '{{ customer.name | slack }} {{ timestamp }}'}]},
        ]}),
    },
    {
        'key': 'teams', 'label': 'Microsoft Teams', 'method': 'POST', 'content_type': 'application/json',
        'auth_type': 'none',
        'help': 'A Teams workflow "Post to a channel when a webhook request is received". Paste the address it gives '
                'you.',
        'url_example': 'https://example.logic.azure.com/workflows/...',
        'body_template': _t({'type': 'message', 'attachments': [{
            'contentType': 'application/vnd.microsoft.card.adaptive', 'content': {
                '$schema': 'http://adaptivecards.io/schemas/adaptive-card.json', 'type': 'AdaptiveCard',
                'version': '1.4', 'body': [
                    {'type': 'TextBlock', 'text': '{{ event_label }}', 'weight': 'Bolder', 'size': 'Medium'},
                    {'type': 'TextBlock', 'text': '{{ summary_markdown }}', 'wrap': True},
                    {'type': 'FactSet', 'facts': [
                        {'title': 'Customer', 'value': "{{ customer.name or '-' }}"},
                        {'title': 'When', 'value': '{{ timestamp }}'}]}]}}]}),
    },
    {
        'key': 'discord', 'label': 'Discord', 'method': 'POST', 'content_type': 'application/json', 'auth_type': 'none',
        'help': 'A webhook of a Discord channel (Edit channel, Integrations).',
        'url_example': 'https://discord.com/api/webhooks/...',
        'body_template': _t({'username': 'IRIS', 'content': '**{{ event_label }}**\n{{ summary_markdown }}',
                             'allowed_mentions': {'parse': []}}),
    },
    {
        'key': 'mattermost', 'label': 'Mattermost', 'method': 'POST', 'content_type': 'application/json',
        'auth_type': 'none', 'help': 'An incoming webhook of a Mattermost channel.',
        'url_example': 'https://mattermost.example.org/hooks/...',
        # an @ in a name must not call a whole channel: a zero-width space after it
        'body_template': _t({'username': 'IRIS',
                             'text': "**{{ event_label }}**\n{{ summary_markdown | replace('@', '@​') }}"}),
    },
    {
        'key': 'jira_comment', 'label': 'Jira comment', 'method': 'POST', 'content_type': 'application/json',
        'auth_type': 'basic',
        'help': 'Adds a comment to the Jira issue whose key is the SOC ID of the case. Choose events of cases. Sign in '
                'with the e-mail address of a Jira account as the user name and an API token as the password.',
        'url_example': 'https://example.atlassian.net/rest/api/2/issue/{{ data.soc_id }}/comment',
        'events': ['case.updated', 'case.time_updated'],
        'body_template': _t({'body': '{{ summary }}\nTime logged on the case: {{ data.total_minutes }} minutes\n'
                                     '{{ url }}'}),
    },
    {
        'key': 'text', 'label': 'Plain text', 'method': 'POST', 'content_type': 'text/plain; charset=utf-8',
        'auth_type': 'none', 'help': 'One short text: the title, the summary and the address of the object.',
        'url_example': 'https://example.org/notify',
        'body_template': '{{ title }}\n{{ summary }}\n{{ url }}\n',
    },
)

# (what to write, what it stands for) - the editor's list
VARIABLES = (
    ('event', 'the event, such as ioc.created'), ('event_label', 'the same in words'),
    ('title', 'one line: the event and the name'), ('summary', 'one sentence: who did what, on which case'),
    ('summary_markdown', 'the summary with links, as Markdown'), ('summary_slack', 'the same for Slack'),
    ('summary_html', 'the same as HTML'), ('url', "the object's page in IRIS"),
    ('timestamp', 'when it happened (UTC)'), ('object_type', 'the kind of object'),
    ('object_id', 'its number'), ('object_name', 'its name'), ('case.id', 'the number of its case'),
    ('case.name', 'the name of its case'), ('case.url', "the case's page"), ('customer.name', 'the customer'),
    ('war_room.name', 'the war room, for its events'), ('severity', 'severity, where there is one'),
    ('tlp', 'TLP, where there is one'), ('actor.name', 'who did it'), ('actor.login', 'their login'),
    ('actor.kind', 'user, service, guest or system'), ('comment.text', 'the comment, for comment events'),
    ('delivery_id', 'the id of this delivery; a repeated try keeps it'),
    ("data | pick('a.b')", 'a field of the object by its path, empty where there is none; * stands for every item of a '
                           'list'),
)

# What a condition can ask about; `data.` + a field of the object works too
CONDITION_FIELDS = ('event', 'object_type', 'customer.name', 'case.id', 'case.name', 'severity', 'tlp', 'actor.login',
                    'actor.name', 'actor.kind', 'war_room.name', 'object_name', 'data.')
