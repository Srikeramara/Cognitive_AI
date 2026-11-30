/**
 * Row action menus. Lesson: the menu closed on any scroll event, so a list refreshing underneath (whose layout
 * shift makes the browser fire a scroll for scroll anchoring) snapped it shut as the user reached for an item.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ActionMenu } from "./shared";

describe("ActionMenu", () => {
  it("stays open through scroll events while its button is on screen, and follows it", () => {
    const onSelect = vi.fn();
    render(<ActionMenu label="Actions for Sneha Patil" items={[{ label: "Reactivate", onSelect }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Actions for Sneha Patil" }));
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Reactivate" }));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("closes once the button has scrolled out of view", () => {
    render(<ActionMenu label="Actions" items={[{ label: "Edit name", onSelect: () => {} }]} />);
    const button = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(button);
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue({ top: -200, bottom: -170, left: 0, right: 32, width: 32, height: 30, x: 0, y: -200, toJSON: () => ({}) });
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
