/** What git reads of the machine beside a repository: its environment and the person's home folder. */
import { homedir } from 'node:os';

/** The environment that the program runs in. */
export const hostEnvironment = (): NodeJS.ProcessEnv => process.env;

/** The person's home folder. */
export const homeFolder = (): string => homedir();
