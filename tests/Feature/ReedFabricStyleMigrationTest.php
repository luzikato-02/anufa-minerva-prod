<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class ReedFabricStyleMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_linked_styles_are_kept_as_text_before_the_styles_table_is_dropped(): void
    {
        $migration = require database_path('migrations/2026_12_01_090000_reed_spec_description_and_free_text_fabric_style.php');
        $migration->down();

        $now = now();
        $spec = DB::table('reed_specs')->insertGetId(['code' => 'RD-90', 'min_stock' => 0, 'created_at' => $now, 'updated_at' => $now]);
        $style = DB::table('reed_fabric_styles')->insertGetId(['code' => 'NY1400', 'reed_spec_id' => $spec, 'is_active' => true, 'created_at' => $now, 'updated_at' => $now]);
        $mounted = DB::table('reeds')->insertGetId(['serial_no' => 'R1', 'reed_spec_id' => $spec, 'status' => 'on_loom', 'grade' => 'A', 'loom_number' => 'L-1', 'fabric_style_id' => $style, 'created_at' => $now, 'updated_at' => $now]);
        $idle = DB::table('reeds')->insertGetId(['serial_no' => 'R2', 'reed_spec_id' => $spec, 'status' => 'in_stock', 'grade' => 'A', 'created_at' => $now, 'updated_at' => $now]);
        // reed_movements is converted by the same loop. It isn't asserted here: SQLite rebuilds the reeds table to
        // drop a column and, inside the test's transaction, can't switch foreign keys off, so the rebuild
        // cascade-deletes movement rows. Postgres alters in place and keeps them.

        $migration->up();

        $this->assertFalse(Schema::hasTable('reed_fabric_styles'));
        $this->assertFalse(Schema::hasColumn('reeds', 'fabric_style_id'));
        $this->assertTrue(Schema::hasColumn('reed_specs', 'description'));
        $this->assertSame('NY1400', DB::table('reeds')->where('id', $mounted)->value('fabric_style'));
        $this->assertNull(DB::table('reeds')->where('id', $idle)->value('fabric_style'));
        $this->assertTrue(Schema::hasColumn('reed_movements', 'fabric_style'));
        $this->assertFalse(Schema::hasColumn('reed_movements', 'fabric_style_id'));
    }
}
