import type { Board } from "./types";

export const LIKES_FOLDER_ID = "folder-likes";

export const DEFAULT_LIKES_FOLDER: Board = {
  id: LIKES_FOLDER_ID,
  name: "Likes",
  description: "Alle videoer og annoncer du liker i Shorts",
  accent_color: "#e11d48",
  parent_id: null,
  created_at: "2026-01-01T00:00:00.000Z",
};

export function isLikesFolder(folderId?: string | null): boolean {
  return (folderId || "").trim() === LIKES_FOLDER_ID;
}

/**
 * Ensures the standard root "Likes" folder always exists and is pinned first.
 */
export function ensureLikesFolder(boards: Board[]): Board[] {
  const existing = boards.find((b) => b.id === LIKES_FOLDER_ID);
  const likesFolder: Board = existing
    ? {
        ...DEFAULT_LIKES_FOLDER,
        ...existing,
        id: LIKES_FOLDER_ID,
        name: existing.name || DEFAULT_LIKES_FOLDER.name,
        parent_id: null,
      }
    : DEFAULT_LIKES_FOLDER;

  return [likesFolder, ...boards.filter((b) => b.id !== LIKES_FOLDER_ID)];
}

export function normalizeParentId(parentId?: string | null): string | null {
  const clean = (parentId || "").trim();
  return clean.length > 0 ? clean : null;
}

/**
 * Returns direct child folders for `parentId` (`null` = top-level folders).
 * Orphaned folders whose `parent_id` points to a non-existent folder ID are
 * automatically surfaced at top-level so no saved folder can ever disappear.
 */
export function getChildFolders(
  boards: Board[],
  parentId: string | null
): Board[] {
  const targetParent = normalizeParentId(parentId);
  const existingIds = new Set(boards.map((b) => b.id));

  return boards.filter((board) => {
    const rawParent = normalizeParentId(board.parent_id);
    if (!rawParent || rawParent === board.id || !existingIds.has(rawParent)) {
      return targetParent === null;
    }
    return rawParent === targetParent;
  });
}

/**
 * Returns the breadcrumb chain `[root, ..., current]` for `folderId`,
 * safely breaking any unexpected cycles.
 */
export function getFolderPath(boards: Board[], folderId: string): Board[] {
  const byId = new Map(boards.map((b) => [b.id, b]));
  const chain: Board[] = [];
  const visited = new Set<string>();

  let cursor = byId.get(folderId) || null;
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    chain.unshift(cursor);
    const parentId = normalizeParentId(cursor.parent_id);
    cursor = parentId ? byId.get(parentId) || null : null;
  }

  return chain;
}

/**
 * Returns `[folderId, ...all descendant folder IDs]`, cycle-safe.
 */
export function getDescendantFolderIds(
  boards: Board[],
  folderId: string
): string[] {
  const result: string[] = [];
  const visited = new Set<string>();
  const queue: string[] = [folderId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    result.push(currentId);

    for (const child of getChildFolders(boards, currentId)) {
      if (!visited.has(child.id)) {
        queue.push(child.id);
      }
    }
  }

  return result;
}

/**
 * Prevents moving a folder into itself or into any of its own descendants.
 */
export function canMoveFolder(
  boards: Board[],
  folderId: string,
  nextParentId: string | null
): boolean {
  const cleanParent = normalizeParentId(nextParentId);
  if (!cleanParent) return true;
  if (cleanParent === folderId) return false;
  const descendants = new Set(getDescendantFolderIds(boards, folderId));
  return !descendants.has(cleanParent);
}

export interface FlattenedFolderEntry {
  board: Board;
  depth: number;
  pathLabel: string;
}

/**
 * Depth-first flattened list of all folders so pickers & dropdowns show
 * subfolders indented directly underneath their parent folder.
 */
export function flattenFoldersForPicker(
  boards: Board[]
): FlattenedFolderEntry[] {
  const out: FlattenedFolderEntry[] = [];
  const visited = new Set<string>();

  const visit = (board: Board, depth: number, trail: string[]) => {
    if (visited.has(board.id)) return;
    visited.add(board.id);

    const nextTrail = [...trail, board.name];
    out.push({
      board,
      depth,
      pathLabel: nextTrail.join(" / "),
    });

    for (const child of getChildFolders(boards, board.id)) {
      visit(child, depth + 1, nextTrail);
    }
  };

  for (const root of getChildFolders(boards, null)) {
    visit(root, 0, []);
  }

  // Fallback for any disconnected cycle nodes so every folder stays reachable
  for (const board of boards) {
    if (!visited.has(board.id)) {
      visit(board, 0, []);
    }
  }

  return out;
}
