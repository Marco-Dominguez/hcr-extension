<?php

namespace App\Models;

class Order
{
    public static function recent()
    {
        return [];
    }

    public function formattedTotal()
    {
        return '0.00';
    }

    public function cancel()
    {
    }
}
