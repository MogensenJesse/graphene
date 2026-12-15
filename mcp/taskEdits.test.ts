// To-do tools, part 2: searching tasks, editing and removing steps, colouring and ordering lists, and ordering tasks.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { joinPath } from "../src/lib/paths";
import {
  addTaskTo,
  createTaskGroup,
  createTaskList,
  listTaskLists,
  listTasks,
  orderTaskGroups,
  orderTaskLists,
  orderTasks,
  updateTaskIn,
  updateTaskList,
} from "./taskTools";
import { withScratchDir } from "./testVault";

const withVault = (run: (vault: string) => Promise<void>) =>
  withScratchDir("tasks2", run);

const titles = async (vault: string, args = {}) =>
  (await listTasks(vault, args)).tasks.map((t) => t.title);

test("tasks are found by their words, as the app's palette does: title, note, steps and in:list", () =>
  withVault(async (vault) => {
    await createTaskList(vault, { name: "Home" });
    await addTaskTo(vault, {
      title: "Buy oat drink",
      note: "from the dairy aisle",
    });
    await addTaskTo(vault, {
      title: "Call the dentist",
      steps: ["ask about milk teeth"],
    });
    await addTaskTo(vault, { title: "Fix the shelf", list: "Home" });

    assert.deepEqual(await titles(vault, { query: "dairy" }), [
      "Buy oat drink",
    ]); // the note
    assert.deepEqual(await titles(vault, { query: "milk" }), [
      "Call the dentist",
    ]); // a step
    assert.deepEqual(await titles(vault, { query: "shelf in:home" }), [
      "Fix the shelf",
    ]);
    assert.deepEqual((await titles(vault, { query: "the -dentist" })).sort(), [
      "Buy oat drink", // "the dairy aisle" is in its note
      "Fix the shelf",
    ]);
    assert.deepEqual(await titles(vault, { query: "zebra" }), []);

    const found = await listTasks(vault, { query: "dairy" });
    assert.equal(found.total, 1);
    assert.match(found.tasks[0].snippet ?? "", /dairy aisle/);
    // the other filters still apply, and a blank query is no query
    assert.equal(
      (await listTasks(vault, { query: "the", list: "Home" })).total,
      1,
    );
    assert.equal((await listTasks(vault, { query: "  " })).total, 3);
  }));

test("steps are retitled and taken off; a wrong step id writes nothing", () =>
  withVault(async (vault) => {
    const task = await addTaskTo(vault, {
      title: "Trip",
      steps: ["tickets", "passport", "hotel"],
    });
    const [tickets, passport, hotel] = task.steps;

    const done = await updateTaskIn(vault, {
      id: task.id,
      edit_steps: [{ id: tickets.id, title: "train tickets" }],
      remove_steps: [passport.id],
      add_steps: ["insurance"],
    });
    assert.deepEqual(
      done.steps.map((s) => s.title),
      ["train tickets", "hotel", "insurance"],
    );
    assert.equal(done.steps[0].id, tickets.id); // the same step, a new title

    await assert.rejects(
      updateTaskIn(vault, {
        id: task.id,
        title: "Changed",
        remove_steps: [hotel.id, "nope"],
      }),
      /no step "nope"/,
    );
    await assert.rejects(
      updateTaskIn(vault, {
        id: task.id,
        edit_steps: [{ id: hotel.id, title: " " }],
      }),
      /needs a title/,
    );
    const after = (await listTasks(vault, {})).tasks[0];
    assert.equal(after.title, "Trip"); // nothing from the refused calls
    assert.equal(after.steps.length, 3);
  }));

test("a list is coloured and uncoloured", () =>
  withVault(async (vault) => {
    const home = await createTaskList(vault, { name: "Home" });
    assert.equal(
      (await updateTaskList(vault, { list: "home", color: "green" })).color,
      "green",
    );
    assert.equal(
      (await listTaskLists(vault)).lists.find((l) => l.id === home.id)?.color,
      "green",
    );
    assert.equal(
      (await updateTaskList(vault, { list: "home", name: "House" })).color,
      "green",
    ); // left out stays
    assert.equal(
      (await updateTaskList(vault, { list: "house", color: null })).color,
      null,
    );
  }));

test("tasks named go first in their list; the same call again changes nothing", () =>
  withVault(async (vault) => {
    // "Newest first" goes by the millisecond of creation: on a fast machine three adds in a row would share one and tie
    const apart = () => new Promise((resolve) => setTimeout(resolve, 5));
    const a = await addTaskTo(vault, { title: "a" });
    await apart();
    const b = await addTaskTo(vault, { title: "b" });
    await apart();
    const c = await addTaskTo(vault, { title: "c" });
    assert.deepEqual(await titles(vault), ["c", "b", "a"]); // newest first until someone orders them

    await orderTasks(vault, { ids: [a.id, b.id] });
    assert.deepEqual(await titles(vault), ["a", "b", "c"]);
    await orderTasks(vault, { ids: [c.id] });
    assert.deepEqual(await titles(vault), ["c", "a", "b"]);
    await orderTasks(vault, { ids: [c.id] });
    assert.deepEqual(await titles(vault), ["c", "a", "b"]);

    await assert.rejects(
      orderTasks(vault, { ids: ["nope"] }),
      /Not among the tasks of "Tasks": nope/,
    );
    await assert.rejects(
      orderTasks(vault, { ids: [a.id, a.id] }),
      /Name each one once/,
    );
    await createTaskList(vault, { name: "Other" });
    await assert.rejects(
      orderTasks(vault, { list: "Other", ids: [a.id] }),
      /Not among the tasks of "Other"/,
    );
  }));

test("lists go first among the lists of their group, groups among the groups; the default list has no rank", () =>
  withVault(async (vault) => {
    const names = async () =>
      (await listTaskLists(vault)).lists.map((l) => l.name);
    await createTaskGroup(vault, { name: "G1" });
    await createTaskGroup(vault, { name: "G2" });
    await createTaskList(vault, { name: "X" });
    await createTaskList(vault, { name: "Y" });
    await createTaskList(vault, { name: "Z" });
    await createTaskList(vault, { name: "In1", group: "G1" });
    await createTaskList(vault, { name: "In2", group: "G1" });
    assert.deepEqual(await names(), ["Tasks", "In1", "In2", "X", "Y", "Z"]);

    await orderTaskLists(vault, { ids: ["Z", "y"] }); // outside any group
    assert.deepEqual(await names(), ["Tasks", "In1", "In2", "Z", "Y", "X"]);
    await orderTaskLists(vault, { group: "g1", ids: ["In2"] });
    assert.deepEqual(await names(), ["Tasks", "In2", "In1", "Z", "Y", "X"]);

    await assert.rejects(
      orderTaskLists(vault, { ids: ["In1"] }),
      /Not among the lists outside any group/,
    );
    await assert.rejects(
      orderTaskLists(vault, { ids: ["Tasks"] }),
      /default list/,
    );
    await assert.rejects(
      orderTaskLists(vault, { ids: ["Nope"] }),
      /no list called/,
    );

    const groups = async () =>
      (await listTaskLists(vault)).groups.map((g) => g.name);
    assert.deepEqual(await groups(), ["G1", "G2"]);
    await orderTaskGroups(vault, { ids: ["g2"] });
    assert.deepEqual(await groups(), ["G2", "G1"]);
    await assert.rejects(
      orderTaskGroups(vault, { ids: ["G9"] }),
      /no group called/,
    );
  }));

test("once a group sits among the lists, ordering puts the named ones first of all of them, and the flag is kept", () =>
  withVault(async (vault) => {
    const dir = joinPath(vault, ".tasks");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      joinPath(dir, "index.json"),
      JSON.stringify({
        version: 1,
        mixed: true,
        groups: [{ id: "g1", name: "G1", order: 2048 }],
        lists: [
          { id: "tasks", name: "Tasks" },
          { id: "x", name: "X", order: 1024 },
          { id: "y", name: "Y", order: 3072 },
        ],
      }),
    );
    await createTaskList(vault, { name: "In", group: "G1" });
    const names = async () =>
      (await listTaskLists(vault)).lists.map((l) => l.name);
    assert.deepEqual(await names(), ["Tasks", "X", "In", "Y"]); // G1 sits between X and Y
    await orderTaskLists(vault, { ids: ["Y"] });
    assert.deepEqual(await names(), ["Tasks", "Y", "X", "In"]);
    await orderTaskGroups(vault, { ids: ["G1"] });
    assert.deepEqual(await names(), ["Tasks", "In", "Y", "X"]);
    const saved = JSON.parse(readFileSync(joinPath(dir, "index.json"), "utf8"));
    assert.equal(saved.mixed, true);
  }));
