/* Caso en línea: PHP: magia de Laravel (scopes y accessors) */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'PHP: scopes y accessors de Laravel';

export function run() {
  const g = analyze([
    {
      path: 'app/Models/User.php',
      text: `<?php
class User extends Model {
  public function scopeActive($q) { return $q->where('active', 1); }
  public function getFullNameAttribute() { return $this->first . ' ' . $this->last; }
  public function setPasswordAttribute($v) { $this->attributes['password'] = bcrypt($v); }
  protected function initials(): Attribute { return Attribute::make(get: fn () => 'X'); }
}
class UserController {
  public function index() {
    $users = User::active()->get();
    $u = $users->first();
    $u->password = 'x';
    $u->initials_short;
    return $u->full_name;
  }
}`,
    },
  ]);
  expectEdge(g, 'UserController.index', 'User.scopeActive', 'call');
  expectEdge(g, 'UserController.index', 'User.getFullNameAttribute', 'call');
  expectEdge(g, 'UserController.index', 'User.setPasswordAttribute', 'call');
}
