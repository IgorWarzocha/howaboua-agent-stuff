// What every bot can do from its first day. Copied into its chat as documents, so it can improve them and add its own.
import learning from "./learning.txt";
import runningAJob from "./running-a-job.txt";
import showingYourWork from "./showing-your-work.txt";

/** A document with this in front of its name is one of the bot's skills. */
export const SKILL = "Skill: ";

export const FIRST_SKILLS = [
	{
		key: "running-a-job",
		name: `${SKILL}Running a job`,
		markdown: runningAJob,
	},
	{
		key: "showing-your-work",
		name: `${SKILL}Showing your work`,
		markdown: showingYourWork,
	},
	{ key: "learning", name: `${SKILL}Learning`, markdown: learning },
];
