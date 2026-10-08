// "Is the user in the middle of typing?" (Phase 3 review MINOR-2). A live refresh that is cut off
// by a network drop makes Next reload the whole page, and text typed into a field would be lost.
// So a screen defers its refresh while a field holds text the user has typed and not yet saved,
// and refreshes once the form is idle (the form was submitted, or the field was cleared).
//
// The decision is a pure function (unit-tested); the small DOM part below only collects the facts.

export type FieldFacts = {
  // A visible, writable text-like field (not a checkbox, button or read-only field).
  editable: boolean;
  focused: boolean;
  // The user typed into it since it was last submitted.
  touched: boolean;
  value: string;
};

// A field is "busy" when it holds text and the user is working in it: it has focus, or the user
// typed into it and has not submitted it yet. A field filled in by the page (a prefilled value
// the user never touched or focused) is not busy, and an empty focused field (the scan box
// waiting for the next scan) is not busy either: nothing would be lost.
export function isFormBusy(fields: readonly FieldFacts[]): boolean {
  return fields.some(
    (field) =>
      field.editable &&
      field.value.trim() !== "" &&
      (field.focused || field.touched),
  );
}

const NON_TEXT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "image",
  "hidden",
  "file",
  "range",
  "color",
]);

function isTextField(
  element: Element,
): element is HTMLInputElement | HTMLTextAreaElement {
  if (element instanceof HTMLTextAreaElement) return true;
  return (
    element instanceof HTMLInputElement && !NON_TEXT_TYPES.has(element.type)
  );
}

// Watches one document: remembers which fields the user typed into, and forgets them when their
// form is submitted. Call dispose() when the screen goes away.
export function watchFormActivity(doc: Document): {
  isBusy: () => boolean;
  dispose: () => void;
} {
  const touched = new WeakSet<Element>();

  function onInput(event: Event) {
    if (event.target instanceof Element && isTextField(event.target)) {
      touched.add(event.target);
    }
  }
  function onSubmit(event: Event) {
    if (!(event.target instanceof HTMLFormElement)) return;
    for (const element of Array.from(event.target.elements)) {
      touched.delete(element);
    }
  }

  doc.addEventListener("input", onInput, true);
  doc.addEventListener("submit", onSubmit, true);

  return {
    isBusy() {
      const fields: FieldFacts[] = [];
      for (const element of Array.from(
        doc.querySelectorAll("input, textarea"),
      )) {
        if (!isTextField(element)) continue;
        fields.push({
          editable: !element.readOnly && !element.disabled,
          focused: doc.activeElement === element,
          touched: touched.has(element),
          value: element.value,
        });
      }
      return isFormBusy(fields);
    },
    dispose() {
      doc.removeEventListener("input", onInput, true);
      doc.removeEventListener("submit", onSubmit, true);
    },
  };
}
