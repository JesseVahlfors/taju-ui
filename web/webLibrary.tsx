import React from "react";
import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { COMPONENTS, COMPONENT_GROUPS } from "@lib/components";
import { Annotatable } from "./annotate";

// The browser renders with the same component definitions the guide is built
// from, but each renderer is wrapped so a part can be clicked to comment on.
// createElement (not a direct call) keeps each component in its own fiber, so
// stateful components like Tabs/Accordion keep working.
const wrapped = COMPONENTS.map((c) =>
  defineComponent({
    name: c.name,
    description: c.description,
    props: c.props as any,
    component: (p: any) =>
      React.createElement(
        Annotatable,
        { statementId: p.statementId },
        React.createElement(c.component as any, p),
      ),
  }),
);

export const webLibrary = createLibrary({
  components: wrapped,
  componentGroups: COMPONENT_GROUPS,
  root: "Page",
});
