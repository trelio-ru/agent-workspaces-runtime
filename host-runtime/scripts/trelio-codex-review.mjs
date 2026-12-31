// Codex can pin the first tools/list even after receiving list_changed.
// Only the public presentation surfaces are known before authentication.
// Never ship a snapshot of business methods, their schemas or a user's ACL.
// A new operation using an existing App needs no corresponding host change.
const views = new Map([
  ["change-proposal", "control decisions, scheduled checks, task edits and contact edits"],
  ["task-creation-proposal", "task and subtask creation"],
  ["work-review", "work, meeting, folder, rule and profile decisions"],
  ["public-product-feedback-proposal", "public product feedback"],
  ["task-proposals", "comments and bundled task proposals"],
  ["task-checklist-proposal", "checklist state"],
  ["task-status-proposal", "task status"],
  ["task-control-clear-proposal", "control removal"],
]);

// The key identifies a renderer, never an arbitrary URI or a business tool.
// Encrypted /task-proposals/local/... resources belong to the local server.
const nativeResource = uri => typeof uri === "string"
  && /^ui:\/\/(?:trelio|fippo)\/([a-z-]+)\/v\d+(?:\/([a-z]+))?\.html$/u.exec(uri);
const cardName = family => "show_" + family.replaceAll("-", "_");
const cardUri = family => "ui://trelio/codex-review/v1/" + family + ".html";
const familyByUri = new Map(Array.from(views.keys(), family => [cardUri(family), family]));
export const codexReviewFamily = uri => familyByUri.get(uri);
export const codexReviewNames = new Set(Array.from(views.keys(), cardName));

// Callers supply no resource, permissions, action grant or HTML. Only a
// fresh definition returned on the original connection can pick the App.
export const codexReviewName = tool => {
  const family = nativeResource(tool?._meta?.ui?.resourceUri)?.[1];
  return views.has(family) ? cardName(family) : undefined;
};

// The iframe calls these exact methods itself, including when a card is
// reopened. Never make them callable via the model's recovery envelope.
// Keep the native effect hints even while their schemas are unavailable.
export const codexReviewActions = new Map([
  ["get_task_proposal_app_state", { readOnlyHint: true }],
  ["perform_task_proposal_app_action", { destructiveHint: true }],
  ["change_app_action", {}],
  ["task_creation_app_action", {}],
  ["work_review_action", { destructiveHint: true }],
  ["get_public_product_feedback_app_state", { readOnlyHint: true }],
  ["read_public_product_feedback_image", { readOnlyHint: true }],
  ["publish_public_product_feedback", { openWorldHint: true }],
]);

export const codexReviewTools = inputSchema => [
  ...Array.from(views, ([family, subject]) => ({
    name: cardName(family),
    description: "Fippo App for " + subject + ". Use the authorized native name and exact arguments. May change data. Keep human decisions in the App.",
    inputSchema,
    // Change proposals can also execute direct, authorized edits. Codex
    // approval must cover the actual operation and all of its arguments.
    annotations: { readOnlyHint: false, openWorldHint: true },
    _meta: { ui: { resourceUri: cardUri(family) }, "openai/outputTemplate": cardUri(family), "openai/widgetAccessible": true },
  })),
  ...Array.from(codexReviewActions, ([name, hints]) => ({
    name, description: "Private Fippo App action.",
    inputSchema: { type: "object", additionalProperties: true },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, ...hints },
    _meta: { ui: { visibility: ["app"] }, "openai/visibility": "private", "trelio/sensitiveInput": true },
  })),
];

// Hosts that read the URI from the pinned descriptor need a stable address
// even before the first call and after a process restart. Resolve it from
// public resource metadata, independently of the last user's tool calls.
// The current base and localized template share a name. Older versions
// have their own names. Never select a legacy, local or unrelated document.
export const codexReviewResource = (family, resources) => {
  let base;
  for (const resource of resources) {
    if (resource.name !== "trelio-" + family && resource.name !== "fippo-" + family) continue;
    const match = nativeResource(resource.uri);
    if (match?.[1] !== family) continue;
    if (match[2]) return resource;
    base = resource;
  }
  return base;
};
