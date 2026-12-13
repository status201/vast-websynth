/**
 * The failure dialogs song import and the demo loader share (song-mode.md
 * REQ-a-rejected-import-is-copyable-in-full). Apart from `song-io-impl.ts` so the
 * demo loader, which is at boot, does not pull the file I/O body in with them.
 */
import { alertDialog } from '../components/dialog';
import {
  buildFailureReport, buildFailureReportFor, failureMessage, isCapped, thrownMessage,
} from '../failure-report';

/**
 * Report a list of parse failures: the first few bulleted, **all** of them on
 * the clipboard (song-mode.md REQ-a-rejected-import-is-copyable-in-full, dialog.md
 * REQ-an-alert-may-offer-copyable-text). The validator collects up to MAX_ERRORS
 * and they are written nowhere else, so the Copy button gets the whole array.
 */
export const failureAlert = (
  title: string, lead: string, errors: string[], file?: string,
): Promise<void> => alertDialog({
  title,
  message: failureMessage(lead, errors),
  copyable: buildFailureReport({ title, file, errors, capped: isCapped(errors) }),
});

/**
 * The same dialog for a step that *threw* rather than returned errors: the
 * message after `lead`, and the report a user can copy
 * (failure-report.md REQ-a-thrown-value-is-named-here).
 */
export const thrownAlert = (title: string, lead: string, e: unknown, file?: string): Promise<void> => {
  const message = thrownMessage(e);
  return alertDialog({
    title,
    message: lead + message,
    copyable: buildFailureReportFor(title, message, file),
    copyLabel: 'Copy error',
  });
};
