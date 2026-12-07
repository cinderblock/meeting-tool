/** SQL files imported `with { type: "text" }`: Bun inlines them as strings. */
declare module "*.sql" {
  const text: string;
  export default text;
}
