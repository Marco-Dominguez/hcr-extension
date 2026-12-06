@extends('layouts.app')

@section('content')
    <h1>{{ $order->formattedTotal() }}</h1>
@endsection
