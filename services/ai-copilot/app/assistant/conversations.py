"""In-memory conversation store (bounded LRU + TTL). Each conversation belongs to one patient (owner check)."""

from __future__ import annotations

import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from uuid import UUID, uuid7

from app.assistant.aliases import ResourceAliases


class ConversationNotFoundError(Exception):
    """Unknown conversation, expired, or owned by another patient (all answered 404: no existence oracle)."""


@dataclass
class Conversation:
    id: UUID
    owner: str
    turns: list[tuple[str, str]] = field(default_factory=list)
    updated_at: float = 0.0
    aliases: ResourceAliases = field(default_factory=ResourceAliases)
    # Slots returned by find_available_slots in this conversation: the only ones the assistant may book.
    offered_slots: set[str] = field(default_factory=set)


class InMemoryConversationStore:
    def __init__(
        self,
        *,
        max_conversations: int = 1000,
        max_turns: int = 10,
        ttl_seconds: float = 3600.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._items: OrderedDict[UUID, Conversation] = OrderedDict()
        self._max_conversations = max_conversations
        self._max_turns = max_turns
        self._ttl = ttl_seconds
        self._clock = clock

    def get_or_create(self, conversation_id: UUID | None, owner: str) -> Conversation:
        now = self._clock()
        if conversation_id is None:
            conversation = Conversation(id=uuid7(), owner=owner, updated_at=now)
            self._items[conversation.id] = conversation
            if len(self._items) > self._max_conversations:
                self._items.popitem(last=False)
            return conversation
        found = self._items.get(conversation_id)
        if found is None or found.owner != owner or now - found.updated_at > self._ttl:
            raise ConversationNotFoundError(str(conversation_id))
        self._items.move_to_end(conversation_id)
        return found

    def append(self, conversation: Conversation, user_text: str, assistant_text: str) -> None:
        conversation.turns += [("user", user_text), ("assistant", assistant_text)]
        del conversation.turns[: -2 * self._max_turns]
        conversation.updated_at = self._clock()
