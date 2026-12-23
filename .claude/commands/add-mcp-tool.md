---
description: Add an MCP tool backed by a module service
argument-hint: <module> <what the tool does>
---

Add an MCP tool: $ARGUMENTS

Follow "Adding an MCP tool" in docs/extending.md. Reuse the module's service function if there is one. Set the hints from what the service really does, because clients use them to decide when to ask a person. Add the tool to the module README.
