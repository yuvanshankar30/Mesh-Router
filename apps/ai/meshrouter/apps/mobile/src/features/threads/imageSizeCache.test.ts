import { describe, expect, it } from "vite-plus/test";

import { readImageSize, rememberImageSize } from "./imageSizeCache";

describe("image sizes", () => {
  it("keeps the first size of a picture and follows only a new shape", () => {
    rememberImageSize("a", { width: 970, height: 567 });
    expect(rememberImageSize("a", { width: 969, height: 567 })).toEqual({
      width: 970,
      height: 567,
    });
    expect(rememberImageSize("a", { width: 567, height: 970 })).toEqual({
      width: 567,
      height: 970,
    });
    expect(rememberImageSize("a", { width: 0, height: 0 })).toEqual({ width: 567, height: 970 });
  });

  it("keeps the 500 used last", () => {
    for (let index = 0; index < 500; index++)
      rememberImageSize(`b${index}`, { width: 2, height: 1 });
    rememberImageSize("b0", { width: 2, height: 1 });
    rememberImageSize("c", { width: 2, height: 1 });
    expect(readImageSize("b0")).not.toBeNull();
    expect(readImageSize("b1")).toBeNull();
    expect(readImageSize("c")).not.toBeNull();
  });
});
