import { expect, it } from "vitest";
import { sayReply } from "./replies";

it("says the agents' buttons in the reader's words, with what each lets through", () => {
  const es = (label: string) => sayReply("es", label);
  expect(["Yes", "No", "Allow", "Allow once", "Deny", "Yes, proceed"].map(es)).toEqual(["Sí", "No", "Permitir", "Permitir una vez", "No permitir", "Sí, adelante"]);
  expect(es("Yes, and don't ask again for npm test commands")).toBe("Sí, y no preguntar más por los comandos npm test");
  expect(es('Yes, and allow access to jesus\\ and echo "exit $?" commands')).toBe('Sí, y permitir el acceso a jesus\\ y los comandos echo "exit $?"');
  expect(es("Yes, and don't ask again for $& {y}")).toBe("Sí, y no preguntar más por $& {y}");
});

it("leaves what it doesn't know as it came", () => {
  expect(sayReply("es", "Yes, and delete everything")).toBe("Yes, and delete everything");
  expect(sayReply("en", "Yes, proceed")).toBe("Yes, proceed");
});
