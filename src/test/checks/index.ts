/* Verificaciones por lenguaje: una por carpeta de samples/ */
import { Graph } from '../expect';
import angular from './angular';
import astro from './astro';
import cpp from './cpp';
import csharp from './csharp';
import dart from './dart';
import elixir from './elixir';
import go from './go';
import graphql from './graphql';
import html from './html';
import java from './java';
import kotlin from './kotlin';
import php from './php';
import powershell from './powershell';
import protobuf from './protobuf';
import python from './python';
import ruby from './ruby';
import rust from './rust';
import scala from './scala';
import shell from './shell';
import sql from './sql';
import svelte from './svelte';
import swift from './swift';
import typescript from './typescript';
import vue from './vue';

export const CHECKS: Record<string, (g: Graph) => void> = { angular, astro, cpp, csharp, dart, elixir, go, graphql, html, java, kotlin, php, powershell, protobuf, python, ruby, rust, scala, shell, sql, svelte, swift, typescript, vue };
