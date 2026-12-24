import home from "@/content/home.json";

/** Display names for tools and libraries (libraries are shown by their package name). */
export const toolNames: Record<string, string> = {
  ...Object.fromEntries(home.libraries.map((l) => [l.id, l.id])),
  ...Object.fromEntries(home.tools.map((t) => [t.id, t.name])),
};

export const logoIds = [...home.tools.map((t) => t.id), ...home.libraries.map((l) => l.id)];
