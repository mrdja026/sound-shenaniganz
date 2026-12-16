import json
import re
import subprocess
from pathlib import Path

root = Path('.scratch')
plan = (root / 'arrangement-plan.md').read_text(encoding='utf-8')
state_path = root / 'arrangement-ticket-ids.json'
state = json.loads(state_path.read_text(encoding='utf-8')) if state_path.exists() else {}
repo = 'mrdja026/sound-shenaniganz'
dependencies = {'A': [], 'B': ['A'], 'C': ['B'], 'D': ['B'], 'E': ['B'],
                'F': ['B'], 'G': ['E', 'F'], 'H': ['E', 23], 'I': ['C', 'D', 'G', 'H']}

def gh(*args):
    result = subprocess.run(['gh', *map(str, args)], text=True, encoding='utf-8', capture_output=True)
    if result.returncode:
        raise RuntimeError(f'gh failed: {args}\n{result.stderr}')
    return result.stdout.strip()

def save():
    state_path.write_text(json.dumps(state, indent=2), encoding='utf-8')

sections = re.findall(r'^## ([A-I]) — ([^\n]+)\n(.*?)(?=^## [A-I] — |^## Dependency map|\Z)', plan, re.M | re.S)
if len(sections) != 9:
    raise RuntimeError('Expected nine ticket sections')

for letter, title, section in sections:
    blockers = [state[item]['number'] if isinstance(item, str) else item for item in dependencies[letter]]
    section = section.lstrip()
    section = re.sub(r'^\*\*Blocked by:\*\*.*?\n\n', '', section, count=1, flags=re.S)
    section = section.replace('**What to build:**', '## What to build\n').replace('**Acceptance criteria:**', '## Acceptance criteria')
    section = section.replace('ticket F', 'the matching ticket').replace('ticket E', 'the workspace ticket').replace('ticket I', 'the final validation ticket')
    body = '## Parent\n\n#27\n\n' + section.strip() + '\n\n## Blocked by\n\n' + ('\n'.join(f'- #{number}' for number in blockers) if blockers else 'None — can start immediately.') + '\n'
    body_path = root / f'arrangement-ticket-{letter}.md'
    body_path.write_text(body, encoding='utf-8')
    if letter not in state:
        url = gh('issue', 'create', '--title', title, '--body-file', str(body_path), '--label', 'ready-for-agent')
        match = re.search(r'/issues/(\d+)$', url)
        if not match:
            raise RuntimeError(f'Unexpected issue URL: {url}')
        state[letter] = {'number': int(match.group(1)), 'url': url, 'dependencies_added': False, 'subissue_added': False}
        save()
        print(f'Created {letter}: {url}', flush=True)
    else:
        gh('issue', 'edit', str(state[letter]['number']), '--body-file', str(body_path))
    issue = state[letter]
    if not issue['dependencies_added']:
        existing = json.loads(gh('api', f'repos/{repo}/issues/{issue["number"]}/dependencies/blocked_by'))
        existing_numbers = {item['number'] for item in existing}
        for blocker in blockers:
            if blocker in existing_numbers:
                continue
            blocker_id = gh('api', f'repos/{repo}/issues/{blocker}', '--jq', '.id')
            gh('api', '--method', 'POST', f'repos/{repo}/issues/{issue["number"]}/dependencies/blocked_by', '-F', f'issue_id={blocker_id}')
        issue['dependencies_added'] = True
        save()
    if not issue['subissue_added']:
        issue_id = gh('api', f'repos/{repo}/issues/{issue["number"]}', '--jq', '.id')
        gh('api', '--method', 'POST', f'repos/{repo}/issues/27/sub_issues', '-F', f'sub_issue_id={issue_id}')
        issue['subissue_added'] = True
        save()
    print(f'Linked {letter}: #{issue["number"]}, blockers {blockers}', flush=True)
