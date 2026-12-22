# Reactions

React to a finished reply without starting another turn.

~~~sh
pi-roam plugin install npm:@howaboua/pi-roam-reactions
~~~

When the agent is idle, use the reaction picker beside a reply. Choose OK, Reconsider, Push or Verify. Choose the same reaction again to remove it. Each person has their own selection.

The agent receives pending reactions with your next ordinary message. Removing a reaction after delivery does not retract the feedback. Commands and queued messages leave reactions pending.

In Settings, edit **Reactions** to change the choices. For example, this list gives Verify a shortcut and sends it immediately when the agent is idle:

~~~json
[{"id":"verify","icon":"🔍","label":"Verify","shortcut":"alt+shift+v","startTurn":true}]
~~~

Shortcuts target the latest reply while you type in that conversation. Roam’s own shortcuts take precedence. Save an empty list to disable reactions. If you use Comms, update it too so the picker can appear beside the saved checkpoint marker.
