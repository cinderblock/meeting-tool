/** A command `decide` turns down, with a message for the person who sent it. */
export class Refusal extends Error {}

export const refuse = (message: string): never => {
  throw new Refusal(message);
};
