export const PLAIN_AUTO_REASONING_GUIDANCE =
	"Raise effort when stuck, assumptions fail, or results contradict predictions. Use low for execution and reconnaissance, medium for planning and investigation, and high for difficult problems that resist multiple approaches. Return to the user's minimum once the path is clear";
export const COMPACT_AUTO_REASONING_GUIDANCE =
	"Stuck, failed assumptions or unexpected results → raise effort. Execution and reconnaissance → low. Planning and investigation → medium. Multiple approaches failed → high. Path clear → return to user's minimum";

export const PATCH_DESCRIPTION = "Add, update, move or delete files";
export const PATCH_SYNTAX =
	"*** Begin Patch / *** End Patch. Actions: *** Add File: path (+ on every line) | *** Update File: path | *** Delete File: path. *** Move to: path immediately after Update File header. Include nonempty @@ hunk (one unchanged context line for pure move). Headers: @@, @@ <exact code line> or @@ -5,6 +5,7 @@. Hunks MUST follow file order and MUST NOT overlap, including context. Merge overlapping hunks. Copy exact context and indentation";

export const WAIT_DESCRIPTION = "Collect output or terminate a running cell";
export const NOTEBOOK_DESCRIPTION =
	"Manage private state and named worktree notebooks. Pass {} for controls";
export const NOTEBOOK_INPUT = 'JSON action string, e.g. {"action":"status"}';

export const MODELS_DESCRIPTION =
	"Classify inputs and generate images. Pass {} for arguments and available models";
export const MODEL_ID = "Exact provider/id";
export const CLASSIFIER_IMAGES = "Only for classifiers with image input";
export const IMAGE_ASPECT_RATIO = 'Model-dependent, e.g. "16:9"';
export const IMAGE_SIZE = 'Model-dependent, e.g. "2K"';
