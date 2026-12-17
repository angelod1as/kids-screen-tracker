import { sql } from "drizzle-orm";

import { activities, categories } from "./schema";

/** D55's switch, also on for every activity of a neutral category (D61). Needs both tables joined. */
export const noteRequiredColumn =
  sql<boolean>`(${activities.noteRequired} or ${categories.neutral})`.mapWith(
    Boolean,
  );
