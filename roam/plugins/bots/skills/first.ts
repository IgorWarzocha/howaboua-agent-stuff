// What every bot can do from its first day. Copied into its chat as documents, so it can improve them and add its own.
import { SKILL_PREFIX } from "../shared/roam-resident/resident.ts";
import learning from "./learning.txt";
import runningAJob from "./running-a-job.txt";
import showingYourWork from "./showing-your-work.txt";

export const FIRST_SKILLS = [
	{
		key: "running-a-job",
		name: `${SKILL_PREFIX}Running a job`,
		markdown: runningAJob,
	},
	{
		key: "showing-your-work",
		name: `${SKILL_PREFIX}Showing your work`,
		markdown: showingYourWork,
	},
	{ key: "learning", name: `${SKILL_PREFIX}Learning`, markdown: learning },
];
