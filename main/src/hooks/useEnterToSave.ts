import { useEffect } from 'react';

interface UseEnterToSaveOptions {
  enabled: boolean;
  onTriggerSave: () => void;
}

export function useEnterToSave({ enabled, onTriggerSave }: UseEnterToSaveOptions) {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Allow normal Enter behavior inside textareas and native buttons/selects
      const tag = target.tagName;
      if (tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT') {
        return;
      }

      // Skip if focus is inside a modal dialog (handled by SaveConfirmModal)
      if (target.closest('[role="dialog"]')) {
        return;
      }

      e.preventDefault();
      onTriggerSave();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, onTriggerSave]);
}