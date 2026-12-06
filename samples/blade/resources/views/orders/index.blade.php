@extends('layouts.app')

@section('content')
    <table>
    @foreach ($orders as $order)
        @include('orders._row', ['order' => $order])
    @endforeach
    </table>
@endsection
