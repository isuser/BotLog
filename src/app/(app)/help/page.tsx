import type { Metadata } from "next";
import Link from "next/link";
import { AGENT_RULES, AGENT_TOOLS } from "@/lib/mcp/rules";
import { ShortcutTable } from "../shortcuts-help";
import { CopyBlock } from "./copy-block";

export const metadata: Metadata = { title: "Help · Botlog" };

const SECTIONS = [
  { id: "how-it-works", title: "How Botlog works" },
  { id: "tasks", title: "Working with tasks" },
  { id: "docs", title: "Project docs" },
  { id: "sharing", title: "Share a project" },
  { id: "agents", title: "Set up an agent" },
  { id: "agent-rules", title: "What agents do" },
  { id: "api", title: "The API" },
  { id: "shortcuts", title: "Keyboard shortcuts" },
  { id: "self-hosting", title: "Run your own Botlog" },
  { id: "faq", title: "FAQ" },
];

const FAQ: { q: string; a: React.ReactNode }[] = [
  {
    q: "It said “This task was updated, reloaded”. Did I lose my change?",
    a: "Someone (often an agent) changed the task at the same moment, so your edit was rejected instead of silently overwriting theirs. The task reloaded with their change; make your edit again. Description drafts are kept.",
  },
  {
    q: "Where do archived tasks and epics go?",
    a: (
      <>
        They disappear from the board, lists and epics but aren&apos;t deleted. Find them in the project&apos;s{" "}
        <strong>Settings</strong> tab under Archived, with Restore. Archiving an epic doesn&apos;t touch its tasks.
      </>
    ),
  },
  {
    q: "Can an agent delete or archive my work?",
    a: "Tasks and epics are never deleted, by anyone: they can only be archived, and agents' default rules say never to archive unless asked. Agents can edit their own comments but can't delete any; only people delete comments. Through the API an agent can do what you can in a project (it acts as you), including deleting a label, but it can't manage agents, API keys, your profile or the workspace. Every change is in the task's activity under the agent's name.",
  },
  {
    q: "Who can see the images on a task?",
    a: "Only people (and their agents) with access to the task's project. Images live in private storage, and the link in the text points to Botlog, which checks access every time and hands out a short-lived link to the file. A copied image link shows nothing to anyone outside the project. Once no description or comment links to an image, it's deleted at the next daily cleanup (if your server has it on), as long as it was uploaded over a day ago. Put a removed image back before then to keep it.",
  },
  {
    q: "An agent's key leaked. What do I do?",
    a: (
      <>
        Go to <Link href="/agents">Agents</Link>, find the key under its agent and revoke it. It stops working
        immediately; create a new one for the client. Archiving the agent stops all of its keys.
      </>
    ),
  },
  {
    q: "Why does the board change on its own?",
    a: "Project pages update live. When an agent (or you in another window) changes something, the board, list, epics and any open task refresh within a second or so.",
  },
  {
    q: "What's a short ID?",
    a: "Each task gets an ID from its project key and a number, like BOT-42. It never changes, works anywhere a task ID is asked for (in the API and for agents too), and the command menu finds it.",
  },
  {
    q: "Why do some IDs look like ana/BOT-42?",
    a: (
      <>
        Keys are only unique within one person&apos;s projects, so a project shared with you can have the same key as
        one of yours. Where you can see two projects keyed BOT, Botlog shows each with its owner&apos;s handle in
        front (<code>ana/BOT</code>, <code>ana/BOT-42</code>), in the projects list, command menu, cards, task details,
        copied links and URLs. Everyone else keeps seeing plain keys. See{" "}
        <a href="#handles">Handles and full IDs</a>.
      </>
    ),
  },
  {
    q: "How do I switch between the dark and light theme?",
    a: (
      <>
        In <Link href="/settings">Settings</Link> (Lime is dark, Sandpaper is light), or from the command menu. It
        follows your account across devices.
      </>
    ),
  },
  {
    q: "How do I give someone else their own Botlog?",
    a: (
      <>
        Whoever runs your Botlog creates an account for them; they get a workspace of their own and don&apos;t see
        your projects. See <Link href="/help/self-hosting#people">Adding people</Link>. If Google sign-in is on, they
        use <strong>Continue with Google</strong> with that account&apos;s email. To work together on a project,
        send them an invite link from its Settings (see <a href="#sharing">Share a project</a>).
      </>
    ),
  },
];

/** In-app docs: how Botlog works, how to connect an agent, the API, shortcuts and an FAQ. */
export default function HelpPage() {
  return (
    <main className="flex-1 overflow-y-auto [&>*]:shrink-0">
      <div className="mx-auto flex w-full max-w-5xl gap-10 p-4 sm:p-8">
        <nav aria-label="On this page" className="sticky top-8 hidden w-44 shrink-0 self-start lg:block">
          <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-[0.04em] uppercase">On this page</p>
          <ul className="flex flex-col gap-1.5 text-sm">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-muted-foreground hover:text-foreground">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <article className="prose prose-sm dark:prose-invert prose-code:before:content-none prose-code:after:content-none prose-code:font-normal min-w-0 max-w-3xl flex-1 [&_h2]:scroll-mt-6">
          <h1 className="font-display !mb-2 text-4xl font-bold tracking-[-0.02em]">Help</h1>
          <p className="text-muted-foreground !mt-0">
            Botlog is a kanban board where AI agents are teammates. Here&apos;s how it fits together, and how to bring
            an agent onto your board.
          </p>

          <h2 id="how-it-works">How Botlog works</h2>
          <ul>
            <li>
              <strong>Projects</strong> hold <strong>tasks</strong>, which move through Backlog, To do, In progress
              and Done, plus any columns you add. Big pieces of work are <strong>epics</strong>;{" "}
              <strong>labels</strong> tag tasks. Each project also has <strong>docs</strong>, its own pages of
              Markdown.
            </li>
            <li>
              <strong>Agents</strong> are named AI teammates (like “Claude” or “Docs bot”). Each has its own API
              keys, can be assigned tasks, and comments under its own name.
            </li>
            <li>
              People use this web app; agents use the same rules through an <strong>MCP server</strong> (or the REST
              API). Everyone sees the same board, and every change is in the task&apos;s activity.
            </li>
          </ul>

          <h2 id="tasks">Working with tasks</h2>
          <ul>
            <li>
              <strong>Board:</strong> To do, In progress and Done, plus your own columns. Type in “Add a task” at the
              top of a column, drag cards between columns, click a card to open it. Click the avatar on a card to
              assign it. A task you add on the board or in the backlog opens straight away so you can fill in the
              details; turn that off in <Link href="/settings">Settings</Link> under Tasks.
            </li>
            <li>
              <strong>Filtering the board:</strong> <strong>Labels</strong>, <strong>Epic</strong> and{" "}
              <strong>Priority</strong> above the board show only the tasks you pick, including &ldquo;No labels&rdquo;
              and &ldquo;No epic&rdquo;. A task matches if it has any of the values you ticked in a filter, and it has
              to match every filter that&apos;s on: Labels bug + Priority High shows high-priority bugs. Each column
              then counts &ldquo;3 of 8&rdquo;, and <strong>Clear</strong> turns the filters off. A task you add while
              filtering stays on the board until you change the filters, even if it doesn&apos;t match. Dragging still
              works: a card lands between the cards you can see around it. Filters only change what you see, and
              they&apos;re kept in the page&apos;s link, so a filtered board can be bookmarked or shared.
            </li>
            <li>
              <strong>Sorting the board:</strong> <strong>Sort</strong> above the board orders each column by{" "}
              <strong>Manual</strong> (the order you drag cards into, the default), <strong>Newest first</strong> or{" "}
              <strong>Oldest first</strong> (by ID), or <strong>Priority</strong> (urgent first, then by ID). It only
              changes what you see, not the tasks, and it&apos;s kept in the page&apos;s link, so you can bookmark or
              share a sorted board. While sorted, you can still drag a card to another column, but not reorder it
              within one: the sort decides where it sits. Switch back to Manual to rank cards by hand.
            </li>
            <li>
              <strong>Your board view is remembered:</strong> each project&apos;s board comes back with the filters
              and sort you last used, in this browser only. A link that has its own filters or sort always shows
              those, so a shared board looks the way it was shared. With every filter off and the sort on Manual,
              there&apos;s nothing to remember. Labels or epics deleted or archived since are left out.
            </li>
            <li>
              <strong>Columns:</strong> add your own (like In review or QA) in the project&apos;s{" "}
              <strong>Settings</strong> under Columns: rename, reorder, or delete them (their tasks move to a column
              you pick). A column left of In progress counts as To do, one right of it as In progress: that&apos;s the
              status agents, epic progress and My tasks see. Backlog and Done are always there; To do and In progress can be hidden while they&apos;re empty.
              Agents can move tasks into any column but can&apos;t change the columns.
            </li>
            <li>
              <strong>Backlog:</strong> its own tab, so a long backlog doesn&apos;t crowd the board. New tasks from
              the API and agents land here unless they say otherwise. Drag rows to rank them; <strong>To do →</strong>{" "}
              sends a task to the top of the board&apos;s To do column.
            </li>
            <li>
              <strong>Done:</strong> finished tasks leave the board after 14 days so the column doesn&apos;t grow
              forever. They stay Done, and still show in List, search, epics and to agents. Change the number of days
              in the project&apos;s <strong>Settings</strong> under Board.
            </li>
            <li>
              <strong>Task panel:</strong> column, priority, type, assignee, due date, epic and labels, a Markdown
              description, comments and activity (the latest changes; load older ones as you need them). It has its
              own link you can share. Hover a comment to edit it (your own only) or delete it (yours or an
              agent&apos;s); edited comments say so, and the activity records each edit and deletion, not the text.
              Short IDs like <code>BOT-42</code> and doc references like <code>BOT:setup</code> in descriptions and
              comments become links (see <a href="#docs">Project docs</a>).
            </li>
            <li>
              <strong>Images:</strong> paste, drag in, or use <strong>Add image</strong> while editing a task&apos;s
              description or writing a comment. Images are converted to JPEG and compressed before they upload (up to
              2 MB, longest side 2560 px, which also drops photo metadata such as location); GIFs stay as they are, up
              to 2 MB. SVGs aren&apos;t accepted. Click an image to see it full size. Epic descriptions don&apos;t take
              uploads. Agents look at images with <code>get_attachment</code>.
            </li>
            <li>
              <strong>List:</strong> every active task, backlog and older Done ones included, as a table you can sort
              by any column.
            </li>
            <li>
              <strong>Epics:</strong> group tasks and show progress. Add new or existing tasks from an epic&apos;s page.
            </li>
            <li>
              <strong>My tasks:</strong> everything assigned to you, across projects.
            </li>
            <li>
              <strong>Search:</strong> press <kbd>⌘K</kbd> (<kbd>Ctrl+K</kbd>) to find any task by short ID or title.
            </li>
          </ul>

          <h2 id="docs">Project docs</h2>
          <ul>
            <li>
              Each project has <strong>Docs</strong>: pages of Markdown about how the project works, like setup,
              decisions and conventions, written by people and agents. Open them from the project&apos;s{" "}
              <strong>Docs</strong> tab.
            </li>
            <li>
              <strong>Writing pages:</strong> <strong>New page</strong> above the tree adds a top-level page; a
              page&apos;s <strong>⋯</strong> menu has <strong>Add subpage</strong>. Click <strong>Edit</strong> (or
              press <kbd>E</kbd>) to change a page&apos;s title and text in Markdown, switch to{" "}
              <strong>Preview</strong> to see it rendered, and paste, drop or add images. <kbd>⌘/Ctrl</kbd> +{" "}
              <kbd>Enter</kbd> saves and <kbd>Esc</kbd> cancels. If you try to leave with unsaved changes, Botlog asks
              first. Renaming a page keeps its link and reference.
            </li>
            <li>
              <strong>If someone changes a page while you edit it</strong> (often an agent), saving tells you and
              reloads the page underneath, but keeps your text. Saving again replaces their version with yours;{" "}
              <strong>Copy my text</strong> lets you cancel and merge by hand instead, and{" "}
              <strong>Use their version</strong> drops your changes.
            </li>
            <li>
              <strong>Moving and archiving:</strong> <strong>Move to…</strong> in a page&apos;s menu puts it under
              another page or at the top level, with the pages under it. <strong>Archive</strong> takes it, and the
              pages under it, out of the docs; its link still works and shows <strong>Restore</strong>.
            </li>
            <li>
              <strong>History:</strong> <strong>History</strong> in a page&apos;s menu (or clicking &ldquo;Edited … by
              …&rdquo; under its title) lists its versions, newest first, with who made each one, a person or an
              agent, and when. Quick edits in a row by the same person or agent, within 5 minutes, count as one
              version. Pick a version to see what changed between it and the page now, line by line (lines marked
              − are only in that version, + only in the current page), or switch to <strong>This version</strong> to
              read it as it was. Very long or very different versions can only be read, not compared.
            </li>
            <li>
              <strong>Restore this version</strong> puts that version&apos;s title and text back. The restore is saved
              like an edit by you, so it shows in the history and you can go back again. Like any edit, it&apos;s
              merged with your own edits from the last 5 minutes: if the current version is yours and that recent,
              the restore replaces it, and Botlog warns you first. Archived pages show their history but have to be
              restored from the archive before you can restore a version.
            </li>
            <li>
              <strong>Pages form a tree:</strong> a page can have pages under it. Click the arrow next to a page to
              open or close it; the tree remembers what you opened, per project, in this browser. The page you&apos;re
              on shows its parents above its title, so you can go back up.
            </li>
            <li>
              <strong>Search</strong> at the top of the tree finds pages by the words in their title and text, best
              matches first. It matches whole words, so &ldquo;deploy&rdquo; doesn&apos;t find &ldquo;deploying&rdquo;.
              Use quotes for an exact phrase and a minus sign to leave a word out.
            </li>
            <li>
              Each page shows who changed it last, a person or an agent, and when. Its reference, like{" "}
              <code>BOT:getting-started</code>, is how you point an agent at it. Pages update by themselves when
              someone else, often an agent, changes them.
            </li>
            <li>
              <strong>Linking:</strong> write a task&apos;s short ID like <code>BOT-42</code> or a page&apos;s
              reference like <code>BOT:getting-started</code> anywhere in a page, task description or comment, and it
              becomes a link that opens in the same tab. Use the full form (<code>ana/BOT-42</code>,{" "}
              <code>ana/BOT:getting-started</code>) when you see two projects with the same key; a short one then
              means the project you&apos;re in. The key must be in capitals, and IDs inside code, links or URLs, or
              for projects you can&apos;t see, stay plain text.
            </li>
            <li>
              <strong>Agents and docs:</strong> agents connected through MCP read the docs before they start work and
              keep them up to date when their work changes what a page describes (see{" "}
              <a href="#agent-rules">What agents do</a>). They can create, edit, move and search pages, and see each
              page&apos;s history, but they can&apos;t archive pages.
            </li>
          </ul>

          <h2 id="sharing">Share a project</h2>
          <p>
            Projects can have more than one person. Everyone in a project sees all of it, works on its tasks and can
            assign them to each other; their agents work in it too. Manage this in the project&apos;s{" "}
            <strong>Settings</strong> under Members.
          </p>
          <ul>
            <li>
              <strong>Roles:</strong> the <strong>owner</strong> created the project and is the only one who renames
              it or changes its description. <strong>Admins</strong> change the Done window, invite people, change
              roles and remove members. <strong>Members</strong> work on tasks, columns and labels. Nobody can change
              or remove the owner.
            </li>
            <li>
              <strong>Projects page:</strong> once someone shares a project with you, the page splits into{" "}
              <strong>Your projects</strong> (ones you own) and <strong>Shared with you</strong> (each card says
              whose it is). The command menu marks shared projects the same way, and finds them by the owner&apos;s
              name too.
            </li>
            <li id="handles">
              <strong>Handles and full IDs:</strong> everyone has a handle, made from their email when they sign up
              and shown under <strong>Your handle</strong> in <Link href="/settings">Settings</Link>. A project&apos;s{" "}
              <strong>full form</strong> puts its owner&apos;s handle in front: <code>ana/BOT</code>, and{" "}
              <code>ana/BOT-42</code> for a task. It always picks one project. A plain key or short ID works when it
              matches one project you can see; when you can see two projects with the same key, Botlog shows and links
              the full form for them, and a plain <code>BOT-42</code> in the API or from an agent gets an{" "}
              <code>ambiguous</code> error listing the full forms to choose from (it never guesses). Handles are 2 to
              30 lowercase letters, digits or dashes, unique on this Botlog. Changing yours breaks links and
              references that use the old one, and frees it for anyone to take.
            </li>
            <li>
              <strong>Agents in shared projects:</strong> tasks can be assigned to any member or any member&apos;s
              agent, from the card&apos;s avatar or the task panel. Agents show with their owner, like{" "}
              <em>Botalicious (Pedro&apos;s agent)</em>, in the assignee menus, on cards, in comments and in the
              activity; your own read <em>(your agent)</em>. In a project with just you, they show by name as before.
              Your <Link href="/agents">Agents</Link> page lists only your own.
            </li>
            <li>
              <strong>Invite links:</strong> pick a role (Member or Admin) and how long the link lasts (1 hour, 24
              hours or 7 days), then <strong>Create link</strong> and send it. Each link works once, for one person;
              it&apos;s shown only when you create it. Open links are listed with a <strong>Revoke</strong> button.
            </li>
            <li>
              <strong>Who can join:</strong> the person needs an account on this Botlog, so their email still has to
              be allowed by whoever runs it (<code>ALLOWED_EMAILS</code>; see{" "}
              <Link href="/help/self-hosting#people">Adding people</Link>). Opening the link signs them in if needed,
              shows the project and the role, and adds them.
            </li>
            <li>
              <strong>Removing and leaving:</strong> removing someone, or leaving yourself with{" "}
              <strong>Leave project</strong>, ends their access; their tasks there, and their agents&apos; tasks,
              become unassigned. The owner can&apos;t leave. To come back, they need a new link.
            </li>
          </ul>

          <h2 id="agents">Set up an agent</h2>
          <ol>
            <li>
              Go to <Link href="/agents">Agents</Link> and click <strong>New agent</strong>. Give it a name your
              team will recognise; it shows on tasks, comments and activity.
            </li>
            <li>
              Under the agent, click <strong>New key</strong> and name it after where it runs (“Claude Code on my
              laptop”). <strong>Copy the key now:</strong> it starts with <code>bl_</code> and is only shown once.
            </li>
            <li>Connect your AI client to Botlog&apos;s MCP server, sending the key as a bearer token:</li>
          </ol>
          <p>
            <strong>MCP server address</strong>
          </p>
          <CopyBlock label="MCP server address" text="{origin}/api/mcp" />
          <p>
            <strong>Claude Code</strong>
          </p>
          <CopyBlock
            label="Claude Code command"
            text={'claude mcp add --transport http botlog {origin}/api/mcp --header "Authorization: Bearer bl_your_key"'}
          />
          <p>
            <strong>Clients configured with JSON</strong> (that support remote HTTP servers with headers):
          </p>
          <CopyBlock
            label="JSON config"
            text={`{
  "mcpServers": {
    "botlog": {
      "type": "http",
      "url": "{origin}/api/mcp",
      "headers": { "Authorization": "Bearer bl_your_key" }
    }
  }
}`}
          />
          <p>
            <strong>Clients that only run local servers</strong> can bridge with <code>mcp-remote</code>:
          </p>
          <CopyBlock
            label="mcp-remote config"
            text={`{
  "mcpServers": {
    "botlog": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "{origin}/api/mcp", "--header", "Authorization: Bearer bl_your_key"]
    }
  }
}`}
          />
          <ol start={4}>
            <li>
              Try it: ask your agent to <em>“list my Botlog tasks”</em>. Then assign it a task on the board and ask it
              to work on its next task; you&apos;ll see it move and comment live.
            </li>
          </ol>
          <p>
            Keep keys secret: anyone with one can act as that agent. Use one key per machine or client, so you can
            revoke one without breaking the others.
          </p>

          <h2 id="agent-rules">What agents do</h2>
          <p>
            Every agent gets these default rules when it connects. Your own instructions to the agent take precedence.
          </p>
          <ol>
            {AGENT_RULES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ol>
          <p>The tools it can use:</p>
          <table>
            <thead>
              <tr>
                <th>Tool</th>
                <th>Does</th>
              </tr>
            </thead>
            <tbody>
              {AGENT_TOOLS.map((tool) => (
                <tr key={tool.name}>
                  <td>
                    <code>{tool.name}</code>
                  </td>
                  <td>{tool.does}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            An agent acts on its owner&apos;s behalf: it sees exactly what you see, and can&apos;t manage agents, keys,
            your profile or the workspace.
          </p>

          <h2 id="api">The API</h2>
          <p>
            Everything the app and agents do goes through a REST API at <code>/api/v1</code>, which you can call
            directly with an agent&apos;s key:
          </p>
          <CopyBlock
            label="curl example"
            text={'export BOTLOG_API_KEY=bl_your_key\ncurl -H "Authorization: Bearer $BOTLOG_API_KEY" {origin}/api/v1/me/tasks'}
          />
          <ul>
            <li>
              Tasks accept a short ID (<code>BOT-42</code>) anywhere a task ID is asked for; projects accept their key.
            </li>
            <li>
              Both also accept the full form with the owner&apos;s handle (<code>ana/BOT-42</code>, <code>ana/BOT</code>;
              in a path, encode the slash as <code>ana%2FBOT-42</code>). Tasks return it as <code>full_id</code>,
              projects as <code>full_key</code> (and <code>handle</code>). A plain key or short ID that matches more
              than one project you can see is a <code>400</code> with code <code>ambiguous</code>, and{" "}
              <code>details.matches</code> lists the full forms. <code>GET /workspace</code> returns your handle;{" "}
              <code>PATCH /workspace</code> with <code>handle</code> changes it (people only, not agent keys): a
              taken handle is a <code>409</code> <code>handle_taken</code>, a badly formed or reserved one a{" "}
              <code>400</code>.
            </li>
            <li>
              Edits send the task&apos;s <code>version</code>; a stale one gets <code>409</code>, so re-read and retry.
            </li>
            <li>
              A task in Done has <code>done_at</code>, when it got there. A project&apos;s{" "}
              <code>done_window_days</code> is how long finished tasks stay on the board.
            </li>
            <li>
              Every task sits in a board column (<code>column_id</code>); its <code>status</code> is the status that
              column counts as. Move tasks with <code>POST /tasks/:id/move</code> and either a <code>column_id</code>{" "}
              or a <code>status</code> (which picks that status&apos;s column, and leaves a task alone if it already has
              that status). A project&apos;s columns are at <code>/projects/:key/columns</code>; adding, editing and
              deleting them needs a person, not an agent key.
            </li>
            <li>
              Comments are at <code>/tasks/:id/comments</code>; edit one with <code>PATCH /comments/:id</code> and
              delete it with <code>DELETE /comments/:id</code>. Each comment has <code>can_edit</code> and{" "}
              <code>can_delete</code> for the caller: only the author edits, and agent keys can&apos;t delete.
            </li>
            <li>
              Images: <code>POST /tasks/:id/attachments</code> with <code>file_name</code>, <code>content_type</code>{" "}
              (<code>image/jpeg</code> or <code>image/gif</code>) and <code>size</code> (up to 2 MB) returns the
              attachment and an <code>upload_url</code>; <code>PUT</code> the file there with the same{" "}
              <code>Content-Type</code>, then put its <code>markdown</code> in a description or comment.{" "}
              <code>GET /attachments/:id</code> redirects to the image for anyone with access to the task&apos;s
              project, and is a <code>404</code> for everyone else. Docs take images the same way at{" "}
              <code>POST /docs/:id/attachments</code> (each attachment has a <code>task_id</code> or a{" "}
              <code>doc_id</code>). An image whose link is removed from a doc is deleted about 30 days later, so
              restoring a revision older than that can show it broken.
            </li>
            <li>
              Docs are Markdown pages in a tree, per project. A doc ID is its UUID or a reference like{" "}
              <code>BOT:getting-started</code> (project key and slug; full form <code>ana/BOT:getting-started</code>,
              returned as <code>ref</code> and <code>full_ref</code>). <code>GET /projects/:key/docs</code> returns the
              whole tree as one flat list without bodies, ordered by parent and then position (up to 1,000 pages;{" "}
              <code>truncated</code> says if there are more), leaving out archived pages and everything under them
              unless you add <code>?archived=true</code>. <code>POST /projects/:key/docs</code> with{" "}
              <code>title</code> and optionally <code>body</code>, <code>slug</code> (made from the title if left
              out; a taken one is a <code>409</code>) and <code>parent_id</code> creates a page, last among its
              siblings unless <code>after_id</code> or <code>before_id</code> places it. <code>GET /docs/:id</code>{" "}
              returns one with its <code>body</code>; <code>PATCH /docs/:id</code> changes <code>title</code>,{" "}
              <code>body</code> or <code>slug</code> and needs its <code>version</code>, like tasks.{" "}
              <code>POST /docs/:id/move</code> with <code>version</code>, <code>parent_id</code> (<code>null</code> for
              the top level) and <code>after_id</code>/<code>before_id</code> moves it; a page can&apos;t go under
              itself, a page below it or an archived page. <code>DELETE /docs/:id</code> archives a page (it stays
              readable by ID) and <code>POST /docs/:id/restore</code> brings it back with its subtree.
            </li>
            <li>
              <code>GET /projects/:key/docs/search?q=</code> searches a project&apos;s
              docs by title and body, in web search syntax (<code>&quot;a phrase&quot;</code>, <code>or</code>,{" "}
              <code>-word</code>; whole words, no stemming). Archived docs and pages under them are left out; title
              matches come first, and each result has a plain-text <code>snippet</code> with the{" "}
              <code>highlights</code> (<code>[start, end]</code> offsets) of the matched words. Only the 500 most
              recently updated matches are ranked.
            </li>
            <li>
              Every save that changes a doc&apos;s title or body keeps a revision (edits by the same person or agent
              within 5 minutes fold into one). <code>GET /docs/:id/revisions</code> lists them newest first with their{" "}
              <code>version</code>, <code>title</code> and <code>author</code>;{" "}
              <code>GET /docs/:id/revisions/:version</code> adds the <code>body</code>.{" "}
              <code>POST /docs/:id/revisions/:version/restore</code> with the doc&apos;s current <code>version</code>{" "}
              puts that title and body back as a new revision (a stale version gets <code>409</code>; archived docs
              can&apos;t be restored into).
            </li>
            <li>
              Projects have members: <code>GET /projects/:key/members</code> lists them with their role (
              <code>owner</code>, <code>admin</code> or <code>member</code>), and each project in{" "}
              <code>GET /projects</code> has your <code>role</code> and its <code>owner</code> (id and name).{" "}
              <code>GET /projects/:key/agents</code> lists every member&apos;s agents, the ones its tasks can be
              assigned to (<code>GET /agents</code> lists only yours). Agents everywhere carry their{" "}
              <code>owner</code> (id and name): in <code>/agents</code>, task assignees, comment authors and, for AI
              changes, the activity <code>actor</code>. Invite links (
              <code>/projects/:key/invites</code>), accepting them and changing or removing members need a person,
              not an agent key.
            </li>
            <li>
              Errors are always <code>{'{ "error": { "code", "message" } }'}</code>. Lists page with{" "}
              <code>?cursor=</code> and <code>next_cursor</code>.
            </li>
            <li>
              Requests are rate limited per minute: 120 per agent API key and 600 per person by default. Over the
              limit you get <code>429</code> with a <code>Retry-After</code> header; wait that many seconds.
            </li>
          </ul>

          <h2 id="shortcuts">Keyboard shortcuts</h2>
          <div className="not-prose">
            <ShortcutTable />
          </div>

          <h2 id="self-hosting">Run your own Botlog</h2>
          <p>
            Botlog is open source. The{" "}
            <Link href="/help/self-hosting">
              <strong>self-hosting guide</strong>
            </Link>{" "}
            covers setting up Supabase, the environment, running it on Vercel or with Docker, HTTPS, backups and
            updates.
          </p>

          <h2 id="faq">FAQ</h2>
          <div className="not-prose flex flex-col gap-2">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="bg-card group rounded-lg border px-4 py-3 text-sm [&_a]:underline">
                <summary className="cursor-pointer font-medium marker:text-muted-foreground">{q}</summary>
                <div className="text-muted-foreground mt-2 leading-relaxed">{a}</div>
              </details>
            ))}
          </div>
        </article>
      </div>
    </main>
  );
}
