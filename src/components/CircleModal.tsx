import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { Circle, Friend } from '../types.ts';
import { FRIEND_COLORS } from '../utils/finance.ts';

interface CircleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateCircle: (circle: Circle) => void;
}

export const CircleModal: React.FC<CircleModalProps> = ({
  isOpen,
  onClose,
  onCreateCircle,
}) => {
  const [name, setName] = useState('');
  const [friendsText, setFriendsText] = useState('');

  if (!isOpen) return null;

  const parsedNames = Array.from(
    new Set(
      friendsText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;

    const now = Date.now();
    const circleId = `circle-${now}-${Math.random().toString(36).slice(2, 6)}`;
    const friends: Friend[] = parsedNames.map((friendName, idx) => ({
      id: `${circleId}-f-${idx + 1}`,
      name: friendName,
      color: FRIEND_COLORS[idx % FRIEND_COLORS.length],
      createdAt: now + idx,
    }));

    onCreateCircle({
      id: circleId,
      name: trimmedName,
      currency: 'BDT',
      friends,
      createdAt: now,
    });

    setName('');
    setFriendsText('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-circle-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between dark:border-slate-800">
          <h2
            id="create-circle-title"
            className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100"
          >
            New Circle
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label
              htmlFor="circle-name-input"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Circle Name
            </label>
            <input
              id="circle-name-input"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Circle name"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="circle-bulk-friends"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Friends (comma or line separated)
            </label>
            <textarea
              id="circle-bulk-friends"
              rows={4}
              value={friendsText}
              onChange={(e) => setFriendsText(e.target.value)}
              placeholder="Name 1, Name 2, Name 3..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {parsedNames.length > 0 && (
              <p className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {parsedNames.length} ready
              </p>
            )}
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="px-5 py-2 rounded-lg bg-emerald-800 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-40 transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              Create
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
