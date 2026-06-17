/** Logical 9:16 story layout used for compose + export. */
export const STORY_LAYOUT_WIDTH = 360;
export const STORY_LAYOUT_HEIGHT = 640;
export const STORY_ASPECT_RATIO = STORY_LAYOUT_WIDTH / STORY_LAYOUT_HEIGHT;

/** Instagram Stories export resolution (9:16). */
export const STORY_EXPORT_WIDTH = 1080;
export const STORY_EXPORT_HEIGHT = 1920;

export const STORY_LAYOUT_TO_EXPORT_SCALE =
  STORY_EXPORT_WIDTH / STORY_LAYOUT_WIDTH;
