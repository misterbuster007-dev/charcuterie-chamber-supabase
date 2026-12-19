# Delivery checks

Use the requesting-code-review and verification-before-completion skills for delivery. For interface work, compare a phone-sized build with the approved preview, exercise the requested interactions, and check the deployed version if publishing. Report what was checked and any gaps in verification.

# UI rules

- Nested windows and sections: the close (✕) button returns to the previous level. It closes the dialog only at the top level.
- Window headers: title is left-aligned. One ✕ close control sits at the top right, at the same offset in every window.
- Swipe-down dismiss: a sheet, dialog, or overlay closes on swipe down only when its scrollable content is at the top (scrollTop 2 or less) at the start of the gesture. If the content is scrolled, the swipe scrolls first. The user must release, scroll back to the top, then swipe again to close.
- Headers: a header must be flush with the top of its container, with no gap above it. Top padding belongs to the header, not to the container.
- Choice boxes: use the themed picker (`bindChoicePicker`) with the single card row design (blue ring, lime selected dot). Do not use native `<select>` dropdowns. New choice boxes must follow this design. Long option text must truncate with an ellipsis and must not overflow the radio circle. The picker must contain only the options, with no header, title, or card padding beyond the option rows.
- Buttons with icons: use `display: inline-flex` with `align-items: center` and a `6px` gap between the icon and the text. Icons and text must be vertically centered and consistently aligned across all buttons.
