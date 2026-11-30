// The floating "Ask the docs" widget: a Fab fixed bottom-right that opens a right-hand,
// modal panel with the themed `<RagChat>`. The host mounts it once at the app root, next to
// `<SignalsDisplay />`, so it is on every page.
import { useCallback, useId, useRef, useState } from 'react';
import { Drawer, Fab, IconButton, Typography, makeStyles } from '@material-ui/core';
import { Close as CloseIcon, QuestionAnswer as AskIcon } from '@material-ui/icons';
import { ThemedRagChat } from '../ThemedRagChat/ThemedRagChat.js';

const useStyles = makeStyles(
  (theme) => ({
    fab: {
      position: 'fixed',
      right: 24,
      bottom: 24,
      zIndex: theme.zIndex.speedDial,
    },
    paper: {
      width: 420,
      maxWidth: '100vw',
      display: 'flex',
      flexDirection: 'column',
      [theme.breakpoints.down('xs')]: {
        width: '100vw',
      },
    },
    header: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing(1),
      padding: theme.spacing(1, 1, 1, 2),
      borderBottom: `1px solid ${theme.palette.divider}`,
    },
    body: {
      flex: 1,
      overflowY: 'auto',
      padding: theme.spacing(2),
    },
  }),
  { name: 'RagChatWidget' }
);

/**
 * Closed, only the Fab shows. Open, a temporary (modal) Drawer traps focus, closes on Esc, a
 * backdrop click or the close button, and returns focus to the Fab. `keepMounted`, so closing
 * keeps the answer and any request in flight. On a screen narrower than 600 px the panel is full
 * width.
 */
export function RagChatWidget(): React.JSX.Element {
  const classes = useStyles();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const titleId = useId();
  const paperRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);
  // The question field, not the panel, gets focus: asking is the only thing to do here.
  const focusQuestion = useCallback(() => {
    paperRef.current?.querySelector('textarea')?.focus();
  }, []);

  return (
    <>
      <Fab
        className={classes.fab}
        color="primary"
        aria-label="Ask the docs"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <AskIcon />
      </Fab>
      <Drawer
        anchor="right"
        variant="temporary"
        open={open}
        onClose={close}
        ModalProps={{ keepMounted: true }}
        SlideProps={{ onEntered: focusQuestion }}
        PaperProps={{
          id: panelId,
          ref: paperRef,
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': titleId,
        }}
        classes={{ paper: classes.paper }}
      >
        <div className={classes.header}>
          <Typography id={titleId} component="h2" variant="h6">
            Ask the docs
          </Typography>
          <IconButton aria-label="Close Ask the docs" onClick={close}>
            <CloseIcon />
          </IconButton>
        </div>
        <div className={classes.body}>
          <ThemedRagChat />
        </div>
      </Drawer>
    </>
  );
}
