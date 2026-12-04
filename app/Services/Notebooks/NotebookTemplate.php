<?php

namespace App\Services\Notebooks;

/** The starting code of a new notebook: a widget and a read-only SQL query on Minerva that reacts to it. */
class NotebookTemplate
{
    public static function render(string $title): string
    {
        $heading = json_encode('# '.$title, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return <<<PY
import marimo

__generated_with = "0.26.1"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    import minerva_nb
    return minerva_nb, mo


@app.cell
def _(mo):
    mo.md({$heading})
    return


@app.cell
def _(mo):
    limit = mo.ui.slider(10, 500, value=100, step=10, label="Rows")
    limit
    return (limit,)


@app.cell
def _(limit, minerva_nb, mo):
    # Read-only: notebooks connect as a role that can SELECT from an allow-list of Minerva tables, nothing else.
    tables = mo.sql(
        f"""
        SELECT table_name
        FROM information_schema.table_privileges
        WHERE grantee = current_user AND privilege_type = 'SELECT'
        ORDER BY table_name
        LIMIT {limit.value}
        """,
        engine=minerva_nb.engine,
    )
    return (tables,)


if __name__ == "__main__":
    app.run()

PY;
    }
}
