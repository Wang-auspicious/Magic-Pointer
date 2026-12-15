import assert from 'node:assert/strict';
import test from 'node:test';
import '../electron/renderer/resource_organization_view';

test('a proposal draft carries its exact Library source, evidence and proposed work', () => {
  const proposal = {
    resourceId: 'r-7',
    title: 'Accessible sliders',
    projectId: 'components',
    projectName: '组件库',
    topic: '无障碍',
    evidence: 'Keyboard navigation',
    proposal: '检查滑块的方向键操作',
  };
  const text = globalThis.ResourceOrganizationView.draft(proposal);
  for (const expected of [
    proposal.title,
    proposal.projectName,
    proposal.evidence,
    proposal.proposal,
    proposal.resourceId,
  ]) {
    assert.ok(text.includes(expected), expected);
  }
});
