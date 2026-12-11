import { expect, test } from "vitest";
import { parseFolds, withFolds } from "./foldState";

test("parseFolds keeps only a note's list of keys, whatever the stored text is", () => {
  expect(parseFolds('{"a":["2:Done:0"],"b":[]}')).toEqual({ a: ["2:Done:0"] });
  expect(parseFolds('{"a":["x",3,null]}')).toEqual({ a: ["x"] });
  for (const bad of [null, "", "nope", "[1]", "3", "null", '{"a":"x"}'])
    expect(parseFolds(bad)).toEqual({});
});

test("withFolds replaces one note's keys, drops a note with none, and forgets the oldest past the cap", () => {
  const all = { a: ["x"], b: ["y"] };
  expect(withFolds(all, "a", new Set(["x", "z"]))).toEqual({
    b: ["y"],
    a: ["x", "z"],
  });
  expect(Object.keys(withFolds(all, "a", new Set(["x"])))).toEqual(["b", "a"]); // the one just changed is the newest
  expect(withFolds(all, "a", new Set())).toEqual({ b: ["y"] });
  expect(all).toEqual({ a: ["x"], b: ["y"] }); // the stored object is not changed

  const many = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => [`n${i}`, ["k"]]),
  );
  const next = withFolds(many, "new", new Set(["k"]));
  expect(Object.keys(next)).toHaveLength(300);
  expect(next.n0).toBeUndefined(); // the oldest went
  expect(next.new).toEqual(["k"]);
});
