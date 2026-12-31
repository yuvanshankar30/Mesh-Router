# Read by the scripts beside it, after they set $here. Gives them the names older installs use.
[ -f "$here/../old-names.env" ] || { echo "apps/ai/ops/old-names.env is missing. Get this copy again." >&2; exit 1; }
. "$here/../old-names.env"

# Where the chats are: an older install keeps its own folder.
data_folder() {
  if [ -d "$1/$OLD_DATA_FOLDER" ]; then echo "$1/$OLD_DATA_FOLDER"; else echo "$1/data"; fi
}
