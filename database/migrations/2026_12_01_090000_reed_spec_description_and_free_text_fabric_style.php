<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Reed specs get a free-text description. The fabric style a reed is reserved for or mounted with becomes free
 * text instead of a link to reed_fabric_styles: each reed and movement keeps the style's code as text, then the
 * link columns and the styles table are dropped.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('reed_specs', function (Blueprint $table) {
            $table->string('description')->nullable()->after('code');
        });

        // SQLite rebuilds a table to drop a column; with foreign keys on, rebuilding reeds would cascade-delete
        // every reed_movements row. Postgres alters in place, so this only matters for the test database.
        Schema::withoutForeignKeyConstraints(function () {
            foreach (['reeds', 'reed_movements'] as $name) {
                Schema::table($name, function (Blueprint $table) {
                    $table->string('fabric_style', 100)->nullable()->after('loom_number');
                });
                DB::table($name)->whereNotNull('fabric_style_id')->update([
                    'fabric_style' => DB::table('reed_fabric_styles')
                        ->select('code')
                        ->whereColumn('reed_fabric_styles.id', "{$name}.fabric_style_id")
                        ->limit(1),
                ]);
                Schema::table($name, function (Blueprint $table) {
                    $table->dropConstrainedForeignId('fabric_style_id');
                });
            }
        });

        Schema::dropIfExists('reed_fabric_styles');
    }

    /** Brings the table and link columns back empty; the styles typed as text are not turned back into rows. */
    public function down(): void
    {
        Schema::create('reed_fabric_styles', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('description')->nullable();
            $table->foreignId('reed_spec_id')->nullable()->constrained('reed_specs')->nullOnDelete();
            $table->decimal('ends_per_10cm', 7, 2)->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });

        Schema::withoutForeignKeyConstraints(fn () => collect(['reeds', 'reed_movements'])->each(function (string $name) {
            Schema::table($name, function (Blueprint $table) {
                $table->foreignId('fabric_style_id')->nullable()->after('loom_number')->constrained('reed_fabric_styles')->nullOnDelete();
                $table->dropColumn('fabric_style');
            });
        }));

        Schema::table('reed_specs', function (Blueprint $table) {
            $table->dropColumn('description');
        });
    }
};
