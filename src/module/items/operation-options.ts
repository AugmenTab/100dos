// Options this system passes on its own document operations, read back by
// Dos100Item's lifecycle methods and hooks. Kept apart from the Item
// document so the operations that set them can import them without
// importing the document.

// Deletion option that lets a locked internal Magazine be deleted: only
// its Weapon's own deletion (or a deletion of the Container tree holding
// it) passes it.
export const DELETE_INTERNAL_MAGAZINE = "dos100DeleteInternalMagazine";

// Deletion option saying the deletion already lists everything it should
// delete (a planned operation), so a Container in it doesn't delete its
// contents as well.
export const CONTENTS_DELETED = "dos100ContentsDeleted";

// Update option saying the children's `active` is being settled by their
// parent (see Dos100Item._childrenOn), not chosen one by one.
export const CHILDREN_SETTLED = "dos100ChildrenSettled";

// Creation option saying the documents are ones an inventory operation
// deleted, put back by its Undo or its rollback, along with the children
// that went with them: what they granted is never granted again.
export const RESTORED = "dos100Restored";

// Creation option saying the documents are a whole copied Container tree,
// already complete, so a created Container doesn't copy its source's
// contents again (see copySourceContents).
export const TREE_COPY = "dos100TreeCopy";
