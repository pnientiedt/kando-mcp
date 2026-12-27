// GraphQL operation strings, mirroring infra/graphql/schema.graphql.
// Field selections ported from web/src/api/operations.ts.

const columnFields = `id label order`;

const subtaskFields = `
  id num boardId storyId title body tags columnId rank
  releaseId estimateHours excludedFromRelease visibleAt assignee creator archivedAt blockedBy activeBlockedBy`;

const storyFields = `
  id num boardId title body tags columnId rank
  releaseId estimateHours visibleAt assignee creator archivedAt blockedBy activeBlockedBy
  subtasks { ${subtaskFields} }`;

const boardFields = `id name key role storyCount columns { ${columnFields} }`;
const tagFields = `id name colorBg colorText`;
const releaseFields = `id name targetDate`;
const membershipFields = `boardId userSub email displayName avatarUrl role`;

export const MY_BOARDS = `query { myBoards { ${boardFields} } }`;

export const GET_BOARD = `
  query GetBoard($boardId: ID!) {
    getBoard(boardId: $boardId) {
      board { ${boardFields} }
      stories { ${storyFields} }
      tags { ${tagFields} }
      foreignBlockers { ref ticket boardKey title }
      releases { ${releaseFields} }
      members { ${membershipFields} }
    }
  }`;

// `archived` (KDO-90): resolveTicket returns archived tickets too, flagged, rather
// than 404ing them. Without it unarchive_ticket could never resolve its own target.
export const RESOLVE_TICKET = `
  query ResolveTicket($key: String!, $num: Int!) {
    resolveTicket(key: $key, num: $num) { boardId storyId subtaskId archived }
  }`;

export const ARCHIVED_ITEMS = `
  query ArchivedItems($boardId: ID!) {
    archivedItems(boardId: $boardId) {
      archivedAt story { ${storyFields} } subtask { ${subtaskFields} }
    }
  }`;

// Mutations return an ACK, not an object: enough to name the ticket, nothing more.
// Deliberately NOT the fat storyFields — that embeds every subtask body, which cost
// ~19,000 tokens to confirm a column change on a 5-subtask container.
const ackStoryFields = `id num boardId`;
const ackSubtaskFields = `id num boardId storyId`;

const storyChange = `boardId kind story { ${ackStoryFields} }`;
const subtaskChange = `boardId kind subtask { ${ackSubtaskFields} }`;
const tagChange = `boardId kind tag { ${tagFields} } deletedId`;
const releaseChange = `boardId kind release { ${releaseFields} } deletedId`;

export const CREATE_STORY = `
  mutation ($boardId: ID!, $title: String!, $columnId: ID!, $body: String,
    $tags: [String!], $releaseId: String, $estimateHours: Float, $visibleAt: String, $assignee: String,
    $blockedBy: [String!]) {
    createStory(boardId: $boardId, title: $title, columnId: $columnId, body: $body,
      tags: $tags, releaseId: $releaseId, estimateHours: $estimateHours,
      visibleAt: $visibleAt, assignee: $assignee, blockedBy: $blockedBy) { ${storyChange} }
  }`;

export const UPDATE_STORY = `
  mutation ($boardId: ID!, $storyId: ID!, $title: String, $columnId: ID, $rank: String,
    $body: String, $tags: [String!], $releaseId: String, $estimateHours: Float,
    $visibleAt: String, $assignee: String, $blockedBy: [String!]) {
    updateStory(boardId: $boardId, storyId: $storyId, title: $title, columnId: $columnId,
      rank: $rank, body: $body, tags: $tags, releaseId: $releaseId,
      estimateHours: $estimateHours, visibleAt: $visibleAt, assignee: $assignee,
      blockedBy: $blockedBy) { ${storyChange} }
  }`;

export const DELETE_STORY = `
  mutation ($boardId: ID!, $storyId: ID!) {
    deleteStory(boardId: $boardId, storyId: $storyId) { boardId kind deletedId }
  }`;

export const ARCHIVE_STORY = `
  mutation ($boardId: ID!, $storyId: ID!) {
    archiveStory(boardId: $boardId, storyId: $storyId) { boardId kind deletedId }
  }`;

export const UNARCHIVE_STORY = `
  mutation ($boardId: ID!, $storyId: ID!) {
    unarchiveStory(boardId: $boardId, storyId: $storyId) { ${storyChange} }
  }`;

/**
 * createSubtask returns a STORY_UPSERT (subtask: null, the story carrying its
 * active subtasks) when the new subtask promotes its parent to a container or
 * changes its derived status (KDO-144) — so the selection must reach story.subtasks.
 * `title` is selected there so the new one can be told from its siblings.
 */
const createSubtaskChange = `boardId kind subtask { ${ackSubtaskFields} } story { id subtasks { ${ackSubtaskFields} title } }`;

export const CREATE_SUBTASK = `
  mutation ($boardId: ID!, $storyId: ID!, $title: String!, $columnId: ID!, $body: String,
    $tags: [String!], $releaseId: String, $estimateHours: Float, $excludedFromRelease: Boolean,
    $visibleAt: String, $assignee: String, $blockedBy: [String!]) {
    createSubtask(boardId: $boardId, storyId: $storyId, title: $title, columnId: $columnId,
      body: $body, tags: $tags, releaseId: $releaseId, estimateHours: $estimateHours,
      excludedFromRelease: $excludedFromRelease, visibleAt: $visibleAt, assignee: $assignee,
      blockedBy: $blockedBy) { ${createSubtaskChange} }
  }`;

export const UPDATE_SUBTASK = `
  mutation ($boardId: ID!, $storyId: ID!, $subtaskId: ID!, $title: String, $columnId: ID,
    $rank: String, $body: String, $tags: [String!], $releaseId: String, $estimateHours: Float,
    $excludedFromRelease: Boolean, $visibleAt: String, $assignee: String, $blockedBy: [String!]) {
    updateSubtask(boardId: $boardId, storyId: $storyId, subtaskId: $subtaskId, title: $title,
      columnId: $columnId, rank: $rank, body: $body, tags: $tags, releaseId: $releaseId,
      estimateHours: $estimateHours, excludedFromRelease: $excludedFromRelease,
      visibleAt: $visibleAt, assignee: $assignee, blockedBy: $blockedBy) { ${subtaskChange} }
  }`;

export const DELETE_SUBTASK = `
  mutation ($boardId: ID!, $storyId: ID!, $subtaskId: ID!) {
    deleteSubtask(boardId: $boardId, storyId: $storyId, subtaskId: $subtaskId) { boardId kind deletedId }
  }`;

export const ARCHIVE_SUBTASK = `
  mutation ($boardId: ID!, $storyId: ID!, $subtaskId: ID!) {
    archiveSubtask(boardId: $boardId, storyId: $storyId, subtaskId: $subtaskId) { boardId kind deletedId }
  }`;

export const UNARCHIVE_SUBTASK = `
  mutation ($boardId: ID!, $storyId: ID!, $subtaskId: ID!) {
    unarchiveSubtask(boardId: $boardId, storyId: $storyId, subtaskId: $subtaskId) { ${subtaskChange} }
  }`;

export const CREATE_TAG = `
  mutation ($boardId: ID!, $name: String!, $colorBg: String!, $colorText: String!) {
    createTag(boardId: $boardId, name: $name, colorBg: $colorBg, colorText: $colorText) { ${tagChange} }
  }`;
export const UPDATE_TAG = `
  mutation ($boardId: ID!, $tagId: ID!, $name: String, $colorBg: String, $colorText: String) {
    updateTag(boardId: $boardId, tagId: $tagId, name: $name, colorBg: $colorBg, colorText: $colorText) { ${tagChange} }
  }`;
export const DELETE_TAG = `
  mutation ($boardId: ID!, $tagId: ID!) {
    deleteTag(boardId: $boardId, tagId: $tagId) { boardId kind deletedId }
  }`;

export const CREATE_RELEASE = `
  mutation ($boardId: ID!, $name: String!, $targetDate: String) {
    createRelease(boardId: $boardId, name: $name, targetDate: $targetDate) { ${releaseChange} }
  }`;
export const UPDATE_RELEASE = `
  mutation ($boardId: ID!, $releaseId: ID!, $name: String, $targetDate: String) {
    updateRelease(boardId: $boardId, releaseId: $releaseId, name: $name, targetDate: $targetDate) { ${releaseChange} }
  }`;
export const DELETE_RELEASE = `
  mutation ($boardId: ID!, $releaseId: ID!) {
    deleteRelease(boardId: $boardId, releaseId: $releaseId) { boardId kind deletedId }
  }`;

const commentFields = `id author text createdAt editedAt`;

export const COMMENTS = `
  query Comments($boardId: ID!, $itemId: ID!) {
    comments(boardId: $boardId, itemId: $itemId) { ${commentFields} }
  }`;

// The mutations return only the key, never the body they were just handed:
// `addComment` yields the id the server assigned, `deleteComment` the id it
// removed. Enough to acknowledge precisely, nothing fetched to be discarded.
export const ADD_COMMENT = `
  mutation ($boardId: ID!, $itemId: ID!, $text: String!) {
    addComment(boardId: $boardId, itemId: $itemId, text: $text) { comment { id } }
  }`;

export const EDIT_COMMENT = `
  mutation ($boardId: ID!, $itemId: ID!, $commentId: ID!, $text: String!) {
    editComment(boardId: $boardId, itemId: $itemId, commentId: $commentId, text: $text) {
      comment { id }
    }
  }`;

export const DELETE_COMMENT = `
  mutation ($boardId: ID!, $itemId: ID!, $commentId: ID!) {
    deleteComment(boardId: $boardId, itemId: $itemId, commentId: $commentId) { deletedId }
  }`;

// KDO-93: cross-board, server-side filtered ticket search, built for this suite.
// The selection is exactly what a lean row needs: no `boardId`/`boardName` (the
// `KEY-N` names the board), no `columnId` (the label is what we show), no `kind`
// (`parent` and `subtaskCount` already say it), and there is no `body` to ask for.
export const GET_TICKETS = `
  query GetTickets($filter: TicketFilter, $limit: Int) {
    getTickets(filter: $filter, limit: $limit) {
      items {
        ticket parent title columnLabel subtaskCount
        tags releaseName assignee assigneeEmail visibleAt archivedAt
        blockedBy activeBlockedBy
      }
      truncated
      boardsSearched
    }
  }`;

// --- Decisions (KDO-130) ----------------------------------------------------
// Mirrors infra/graphql/schema.graphql's Decision family + web/src/api/operations.ts's
// `decisionFields`, ported to this file's anonymous-operation style.
const decisionFields = `
  id num boardId title description options { id label rating reasoning isCustom correctedReasoning }
  assignee status resolution { chosenOptionId resolvedBy resolvedAt } keywords createdAt createdBy`;

export const CREATE_DECISION = `
  mutation ($boardId: ID!, $title: String!, $description: String, $options: [DecisionOptionInput!],
    $keywords: [String!], $assignee: String) {
    createDecision(boardId: $boardId, title: $title, description: $description, options: $options,
      keywords: $keywords, assignee: $assignee) { boardId kind decision { ${decisionFields} } }
  }`;

// `resolvedAfter` is HISTORY-only server-side (ignored, not an error, on RELEVANT/ALL) —
// the tool that calls this rejects the combination itself, louder than a silent no-op.
export const LIST_DECISIONS = `
  query ($boardId: ID!, $filter: DecisionFilter, $cursor: String, $keyword: String, $resolvedAfter: AWSDateTime) {
    listDecisions(boardId: $boardId, filter: $filter, cursor: $cursor, keyword: $keyword,
      resolvedAfter: $resolvedAfter) {
      items { ${decisionFields} }
      nextCursor
      totalCount
    }
  }`;

export const RESOLVE_DECISION = `
  mutation ($boardId: ID!, $decisionId: ID!, $chosenOptionId: ID, $customOption: DecisionOptionInput,
    $correctedReasoning: String) {
    resolveDecision(boardId: $boardId, decisionId: $decisionId, chosenOptionId: $chosenOptionId,
      customOption: $customOption, correctedReasoning: $correctedReasoning) { boardId kind decision { ${decisionFields} } }
  }`;

export const REOPEN_DECISION = `
  mutation ($boardId: ID!, $decisionId: ID!) {
    reopenDecision(boardId: $boardId, decisionId: $decisionId) { boardId kind decision { ${decisionFields} } }
  }`;

// KDO-137: a hard, unrecoverable delete (KDO-136) — same generic BoardChange shape
// as DELETE_TAG/DELETE_RELEASE (a deletedId, not a nested entity: it's gone).
export const DELETE_DECISION = `
  mutation ($boardId: ID!, $decisionId: ID!) {
    deleteDecision(boardId: $boardId, decisionId: $decisionId) { boardId kind deletedId }
  }`;

// KDO-128: resolve a `KEY-D-N` decision ref, same shape as resolveTicket for
// tickets — unlike TicketRef, it carries the full Decision (no separate getDecision
// query), which is what lets resolve_decision match chosenOption by label without
// a second round trip.
export const RESOLVE_DECISION_REF = `
  query ($key: String!, $num: Int!) {
    resolveDecisionRef(key: $key, num: $num) { boardId decision { ${decisionFields} } }
  }`;

// KDO-99: the loop's task-selection rule, server-side. `excludeTags` are NAMES,
// resolved per board — the loop's `human-needed`/`pending-ship` conventions stay
// the caller's, not Kando's. Always a list: 0 or 1 entry for a target, so the
// tool takes the first. No `boardId`/`boardKey` in the selection — `KEY-N`
// already names the board.
export const NEXT_TASK = `
  query NextTask($target: String, $targets: [String!], $excludeTags: [String!], $unblockingTags: [String!],
    $requireTag: String) {
    nextTask(target: $target, targets: $targets, excludeTags: $excludeTags, unblockingTags: $unblockingTags,
      requireTag: $requireTag) {
      ticket kind id storyId columnId title
    }
  }`;

// KDO-219/220: the same selection, block by block (board + release). A separate
// document on purpose: an older backend rejects the whole request for the
// unknown argument, type or fields, and next_task then sends NEXT_TASK.
export const NEXT_TASK_BLOCK = `
  query NextTask($target: String, $targets: [String!], $excludeTags: [String!], $unblockingTags: [String!],
    $requireTag: String, $block: NextTaskBlockInput) {
    nextTask(target: $target, targets: $targets, excludeTags: $excludeTags, unblockingTags: $unblockingTags,
      requireTag: $requireTag, block: $block) {
      ticket kind id storyId columnId title releaseId releaseName
    }
  }`;

// KDO-179/180: the numbers of one loop over the same targets as nextTask.
export const LOOP_PREVIEW = `
  query LoopPreview($targets: [String!], $since: AWSDateTime!, $excludeTags: [String!], $unblockingTags: [String!],
    $requireTag: String, $pendingShipTag: String, $humanNeededTag: String) {
    loopPreview(targets: $targets, since: $since, excludeTags: $excludeTags, unblockingTags: $unblockingTags,
      requireTag: $requireTag, pendingShipTag: $pendingShipTag, humanNeededTag: $humanNeededTag) {
      done { count tickets } working { count tickets } planned { count tickets }
      pendingShip { count tickets } humanNeeded { count tickets }
    }
  }`;

// KDO-164: image attachments. Cookies for reading, presigned POST for writing.
export const ATTACHMENT_ACCESS = `
  query AttachmentAccess($boardId: ID!) {
    attachmentAccess(boardId: $boardId) { policy signature keyPairId expiresAt }
  }`;

export const ATTACHMENT_UPLOAD_URL = `
  mutation AttachmentUploadUrl($boardId: ID!, $itemId: ID, $contentType: String!) {
    attachmentUploadUrl(boardId: $boardId, itemId: $itemId, contentType: $contentType) { id url fields }
  }`;

export const CONFIRM_ATTACHMENT = `
  mutation ConfirmAttachment($boardId: ID!, $attachmentId: ID!) {
    confirmAttachment(boardId: $boardId, attachmentId: $attachmentId) { id url }
  }`;
