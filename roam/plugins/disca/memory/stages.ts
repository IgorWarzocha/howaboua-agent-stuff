/** `limit`: how much of the chosen context limit. `model`: how much of what the model can take at all. */
export const STAGES = [
	{
		limit: 0.5,
		model: 0.5,
		text: "Save a short checkpoint with remember so you can pick up where you left off. Keep going in this window.",
	},
	{
		limit: 0.75,
		model: 0.7,
		text: "At the next natural break, update your checkpoint with remember, call brain_kickflip and finish your reply. The next exchange starts fresh.",
	},
	{
		limit: 1,
		model: 0.85,
		text: "Your window is full. Save a checkpoint with remember now, before anything else. Then call brain_kickflip and finish your reply.",
	},
];
