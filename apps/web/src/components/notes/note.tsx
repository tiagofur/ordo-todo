'use client';

import { useDraggable } from '@dnd-kit/core';
import { Note } from '@ordo-todo/api-client';
import { cn } from '@/lib/utils';
import { Button } from '@ordo-todo/ui';
import { X, GripVertical } from 'lucide-react';
import { useDeleteNote, useUpdateNote } from '@/lib/api-hooks';
import { useState, useEffect, useRef } from 'react';
import { toast } from 'sonner';

interface NoteItemProps {
  note: Note;
}

export function NoteItem({ note }: NoteItemProps) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: note.id,
  });
  
  const updateNote = useUpdateNote();
  const deleteNote = useDeleteNote();
  const [content, setContent] = useState(note.content);
  // Último contenido confirmado por el servidor. Mientras el texto local
  // difiera (edits en vuelo), un refetch —invalidación de un guardado previo
  // u otro usuario— NO debe pisar lo que el usuario está escribiendo.
  const lastSavedRef = useRef(note.content);
  const contentRef = useRef(content);
  contentRef.current = content;

  useEffect(() => {
    if (contentRef.current === lastSavedRef.current) {
      lastSavedRef.current = note.content;
      setContent(note.content);
    }
  }, [note.content]);

  // Debounce update to server
  useEffect(() => {
    const timer = setTimeout(() => {
      if (content !== lastSavedRef.current) {
        const payload = content;
        updateNote.mutate(
          { id: note.id, data: { content: payload } },
          {
            onSuccess: () => {
              lastSavedRef.current = payload;
            },
            onError: () => {
              toast.error('Failed to save note');
            },
          },
        );
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [content, note.id, updateNote]);

  // Flush al desmontar: navegar/cerrar el board no debe perder edits pendientes.
  useEffect(
    () => () => {
      if (contentRef.current !== lastSavedRef.current) {
        updateNote.mutate({
          id: note.id,
          data: { content: contentRef.current },
        });
      }
    },
    [note.id, updateNote],
  );

  // We use transform for the drag preview movement
  const style = transform ? {
    transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
  } : undefined;

  return (
    <div
      ref={setNodeRef}
      style={{
        ...style,
        left: note.x,
        top: note.y,
        width: note.width,
        height: note.height,
        backgroundColor: note.color,
      }}
      className={cn(
        "absolute shadow-md rounded-md flex flex-col p-2 group transition-shadow hover:shadow-lg",
      )}
    >
      <div className="flex justify-between items-center mb-1">
         {/* Grip handle for dragging */}
         <div 
            className="cursor-grab active:cursor-grabbing p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 opacity-0 group-hover:opacity-100 transition-opacity"
            {...listeners} 
            {...attributes}
         >
            <GripVertical className="h-4 w-4" />
         </div>

        <Button 
            variant="ghost" 
            size="icon" 
            className="h-6 w-6 opacity-0 group-hover:opacity-100 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700"
            onClick={() => deleteNote.mutate(note.id)}
        >
            <X className="h-3 w-3" />
        </Button>
      </div>
      <textarea
        className="flex-1 w-full bg-transparent resize-none border-none focus:outline-none text-sm text-gray-800 placeholder:text-gray-500"
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="Write something..."
      />
    </div>
  );
}
